#!/bin/bash
# 由管理员安装为服务器上的 /usr/local/sbin/deploy-signal，说明见 docs/deployment.md。
# Runner 只能从标准输入交来一个提交号，脚本自己从 GitHub 取代码，且只接受 main 上的提交。
set -euo pipefail
umask 077
cd /
IFS= read -r sha
[[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo '需要完整的提交号' >&2; exit 2; }
exec 9>/run/signal-deploy.lock
flock -w 300 9

service=signal
repo=https://github.com/modelctx-ai/signal.git
# sudo 会清除环境变量，所以只有管理员以 root 运行时才能换分支。
ref=${SIGNAL_DEPLOY_REF:-refs/heads/main}
listen=10.1.1.6
data=/var/lib/signal
backups=/var/backups/signal
env_file=/etc/signal.env
user=$(id -u signal):$(id -g signal)
image=$service:$sha
work=$(mktemp -d /tmp/signal-deploy.XXXXXXXX)
probe= old= candidate= backup=

# 恢复旧容器和切换前的数据库。新版本可能已经升级了表结构，旧版本不一定能读。
rollback() {
    echo '部署失败，恢复原来的版本' >&2
    docker logs --tail 50 "$candidate" >&2
    docker stop -t 15 "$candidate" >/dev/null
    docker rm "$candidate" >/dev/null
    [[ -n $old ]] || return
    if [[ -n $backup ]]; then
        mkdir "$backup/failed"
        mv "$data"/signal.db* "$backup/failed/" 2>/dev/null
        [[ ! -d $backup/failed/signal.db-files ]] || mv "$backup/failed/signal.db-files" "$data/"
        cp -a "$backup"/signal.db* "$data/"
    fi
    docker rename "$old" "$service"
    docker start "$old" >/dev/null
    verify "http://$listen:4000" || echo '恢复后健康检查仍未通过' >&2
}
cleanup() {
    local rc=$?
    set +e
    [[ -z $probe ]] || docker stop -t 5 "$probe" >/dev/null
    [[ -z $candidate ]] || rollback
    rm -r -- "$work"
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

verify() {
    curl -fsS -o /dev/null --max-time 4 --retry 15 --retry-delay 1 --retry-all-errors "$1/health" &&
        curl -fsS --max-time 5 "$1/" | grep -q '<div id="root"' &&
        [[ $(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' -X POST "$1/graphql") == 401 ]]
}

git init -q --bare "$work/repo"
cd "$work/repo"
GIT_TERMINAL_PROMPT=0 git fetch -q --no-tags "$repo" "$ref"
git merge-base --is-ancestor "$sha" FETCH_HEAD || { echo "$sha 不在 $ref 上" >&2; exit 1; }
git show "$sha:deploy/deploy.sh" | cmp - "$0" || {
    echo '部署脚本有改动，请先审核并更新服务器上的 /usr/local/sbin/deploy-signal' >&2
    exit 1
}

running=$(docker inspect --format '{{index .Config.Labels "signal.revision"}}' "$service" 2>/dev/null || true)
if [[ -n $running && $running != "$sha" ]] && git merge-base --is-ancestor "$sha" "$running" 2>/dev/null; then
    echo "线上的 $running 更新，跳过 $sha"
    exit 0
fi

[[ -e $env_file ]] || install -m 0600 /dev/null "$env_file"
settings=$(sha256sum <"$env_file" | cut -c1-64)
# 构建来源信息带有时间，会让相同内容得到不同的镜像 ID。
git archive "$sha" | docker build --provenance=false -q -t "$image" - >/dev/null
new_id=$(docker image inspect --format '{{.Id}}' "$image")
current=$(docker inspect --format '{{.Image}} {{index .Config.Labels "signal.settings"}} {{.State.Running}}' "$service" 2>/dev/null || true)
if [[ $current == "$new_id $settings true" ]]; then
    verify "http://$listen:4000"
    [[ $running == "$sha" ]] || docker image rm "$image" >/dev/null
    echo "$sha 的镜像和配置与线上相同，无需重启"
    exit 0
fi

# 先用空数据库试运行，确认镜像能启动，再停旧服务。
probe=$(docker run --rm -d -p 127.0.0.1::4000 "$image")
verify "http://$(docker port "$probe" 4000/tcp)"
docker stop -t 5 "$probe" >/dev/null
probe=

install -d -m 0700 "$backups"
old=$(docker inspect --format '{{.Id}}' "$service" 2>/dev/null || true)
# 用主机网络直接监听内网地址：开机时内网还没连上会启动失败，由重启策略重试。
new=$(docker create --network host --restart unless-stopped --user "$user" \
    --cap-drop ALL --security-opt no-new-privileges \
    --label "signal.revision=$sha" --label "signal.settings=$settings" --env-file "$env_file" -e "HOST=$listen" \
    -v "$data:/data" --log-opt max-size=10m --log-opt max-file=3 "$image")
[[ -z $old ]] || docker rename "$old" "$service-previous-${old:0:12}"
candidate=$new
docker rename "$candidate" "$service"
if [[ -n $old ]]; then
    docker stop -t 15 "$old" >/dev/null
fi
if [[ -e $data/signal.db ]]; then
    dir=$backups/$(date +%Y%m%d-%H%M%S)-${sha:0:12}
    mkdir "$dir"
    find "$data" -maxdepth 1 -type f -name 'signal.db*' -exec cp -a -t "$dir" {} +
    backup=$dir
fi
docker start "$candidate" >/dev/null
verify "http://$listen:4000"
[[ $(docker inspect --format '{{.State.Running}} {{.RestartCount}}' "$candidate") == 'true 0' ]]
candidate=
echo "已部署 $sha"

# 保留刚替换的容器和最近 10 份数据库备份。
while read -r name; do
    [[ $name =~ ^signal-previous-[0-9a-f]{12}$ && $name != "$service-previous-${old:0:12}" ]] || continue
    previous=$(docker inspect --format '{{.Config.Image}}' "$name")
    docker rm "$name" >/dev/null
    [[ $previous == "$image" ]] || docker image rm "$previous" >/dev/null || true
done < <(docker ps -a --filter status=exited --filter "name=$service-previous-" --format '{{.Names}}')
find "$backups" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | head -n -10 | xargs -r rm -r --
