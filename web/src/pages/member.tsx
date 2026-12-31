import { Settings } from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import { EventFeed } from "../common/activity.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { memberPath } from "../lib/paths.ts";
import { Avatar } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { Empty, Failed, PageHeader } from "../ui/page.tsx";

/** 某个成员的全部操作。 */
export function MemberActivity({ handle }: { handle: string }) {
  const { data: members, error } = useRead("member.list", {});
  const member = members?.find((m) => m.handle === handle);
  if (!member)
    return members ? (
      <Empty>{tr("没有这个成员", "Member not found")}</Empty>
    ) : (
      <Failed error={error} />
    );
  return (
    <>
      <PageHeader
        title={
          <>
            <Avatar member={member} />
            <h1>{member.name}</h1>
          </>
        }
        actions={
          <IconButton
            label={tr("成员设置", "Member settings")}
            onClick={() => navigate(memberPath(handle))}
          >
            <Settings />
          </IconButton>
        }
      />
      <EventFeed member={member.id} />
    </>
  );
}
