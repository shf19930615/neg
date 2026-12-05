# sample-game — Sample: 脚手架自检

用 neg 做的游戏（`pnpm new` 脚手架）。

- 浏览器：`corepack pnpm neg dev --games` → http://127.0.0.1:5174/sample-game/
- 无头：`corepack pnpm neg probe --game sample-game` / `neg simulate --game sample-game` / `neg validate --game sample-game`
- 资产：`corepack pnpm neg assets gen --game sample-game --pretty`（data/forge.yaml + forge.ts → assets/；换人做资源：`neg assets import`）
- 门禁：`neg screenshot --games --demo sample-game` · `neg stress --games --demo sample-game` · `neg ship --games`
- 适合度记录：FRICTION.md（造游戏时引擎哪里别扭 —— 这是引擎改进的依据）
