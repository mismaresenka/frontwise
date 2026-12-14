# AI mistakes log

When the human corrects something the coding agent did wrong, it is recorded here: the date, what the agent did, what was wrong and how it was fixed. This log is part of the portfolio.

| Date | What the agent did | What was wrong | How it was fixed |
| --- | --- | --- | --- |
| 2026-12-10 | Told the owner to raise the Podman machine's memory from 2 GiB to 8 GiB before starting Supabase. | On the WSL provider, `podman machine set --memory` doesn't control the VM; WSL gives it half the host RAM. The VM already had about 7.7 GiB. The agent hadn't checked what the VM actually saw. | Caught by the agent itself after the owner started the machine: checked `podman info` (`MemTotal`) and withdrew the advice. Lesson: check what the system actually reports before prescribing a setting. |
| 2026-12-14 | After a dependency change pulled from the Mac, told the owner that `compose rm -sf app worker` then `up --build` would replace the containers' stale `node_modules`. | podman-compose gives the `/app/node_modules` and `/app/.next` "anonymous" volumes fixed names (`frontwise_app_<hash>`) and reattaches them to new containers, so the old packages survived. The app kept failing on `@openrouter/ai-sdk-provider` and the worker crashed on `grammy`. The agent had assumed Docker's behaviour. | The owner asked whether the restart had worked. The agent inspected the container mounts, confirmed the image had the package and the volume didn't, removed the four `frontwise_app_*`/`frontwise_worker_*` volumes and recreated both containers. The README now gives the Podman steps. |
