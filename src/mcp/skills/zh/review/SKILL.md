---

name: review
description: 验收 Signal 中待审核的交付，给出通过或退回。用户说“验收”“审核 WEB-42”时使用。
---

# 验收交付

参数是 Issue 编号。没有编号时，用 `issue.list` 加条件 `{"field":"pending_review","op":"is","value":true}` 查找。

1. 用 `issue.get` 读取。`reviewMode.effective` 为 `human` 时只能由人验收，告诉用户到网页处理，然后停下。
2. 不能验收本会话自己的交付，会得到 `self_review`。
3. 对照验收标准逐条核实最近一次交付。打开证据，能运行的就运行，不只看说明。
4. `answersChangedSince` 为真表示交付后人改过答复，检查成果是否仍然符合。
5. 看 `dependents` 的 `awaits`：下游等待的结果字段是否已填、值是否属实。
6. 给出结论：
   - 全部满足：`review.accept`，`note` 写核实了什么。缺少的结果字段可以补充，不能改写已有的。
   - 有不满足：`review.reject`，`reason` 逐条写哪里不符、怎样算通过。

拿不准是否满足时不要通过，用 `comment.create` 写明疑问。
