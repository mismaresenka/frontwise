# AI mistakes log

When the human corrects something the coding agent did wrong, it is recorded here: the date, what the agent did, what was wrong and how it was fixed. This log is part of the portfolio.

| Date | What the agent did | What was wrong | How it was fixed |
| --- | --- | --- | --- |
| 2026-12-10 | Told the owner to raise the Podman machine's memory from 2 GiB to 8 GiB before starting Supabase. | On the WSL provider, `podman machine set --memory` doesn't control the VM; WSL gives it half the host RAM. The VM already had about 7.7 GiB. The agent hadn't checked what the VM actually saw. | Caught by the agent itself after the owner started the machine: checked `podman info` (`MemTotal`) and withdrew the advice. Lesson: check what the system actually reports before prescribing a setting. |
