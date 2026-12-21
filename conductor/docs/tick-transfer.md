# Do tick counts transfer between 100 ms and 400 ms ticks?

Measured 2026-12-22 on worker conductor4w3, isolated instance 4, one run per arm, each from the same library
save, `--until ticks:2000`. Engine restarted at `NODE_TICKRATE=100`, then `400`. Single repeats: noise is unmeasured.

| plan / task | save | tick ms | latency | ticks | XP | XP/tick | actions | failures |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| thieving Knight of Ardougne (r14) | lib:ardougne-knights-t72 | 100 | none | 2000 | Thieving 552,165 (72->94) | 276 | 337 pickpocket steps, 406 loops | 67 stunned, 16 low-hp eats, idle 69 ticks |
| same | same | 400 | none | 2000 | Thieving 455,220 (72->92) | 228 | 291 pickpocket steps, 360 loops | 65 stunned, 15 low-hp eats, idle 75 ticks |
| same | same | 400 | +40 ms each way (TCP delay proxy) | - | - | - | - | NOT MEASURED (run produced no result; instance went down when wrapping up) |
| combat Cow, Protect from Melee flicked + Ultimate Strength | lib:knights-sword-strong | 100 | none | 2000 | Strength 74,500 + HP 24,595 (60->70) | 37.3 str | 103 kills, 627 fights, 644 flick interrupts | idle 320 ticks, no failures |
| same | same | 400 | none | 2000 | Strength 80,600 + HP 26,610 (60->71) | 40.3 str | 101 kills, 699 fights, 645 flick interrupts | idle 444 ticks, no failures |
| same | same | 400 | +40 ms each way | - | - | - | - | NOT RUN |
| fletch-99 (make-x) | - | - | - | - | - | - | - | NOT RUN (skipped as the brief allowed) |

## Reading

- Prayer-flick combat: 100 ms and 400 ms match. Flick interrupts were 644 vs 645 and kills 103 vs 101, so no
  missed flicks and no lost ticks at 400 ms (XP/tick was 8% higher at 400, within one-run noise, partly level-ups).
- Thieving: 400 ms did 14% fewer pickpocket attempts in 2000 ticks (291 vs 337) with the same stun count, so about 18%
  less XP per tick. Part is level-up and random-roll noise. The cause of the extra ~1 tick per attempt at 400 ms was
  not investigated. Treat it as an open question, not as proven bot slowness.
- Earlier A/B (journal 2026-12-20T05:40Z, tickrate branch cb6f1b801): no lost ticks between 200 and 400 ms.
- Latency proxy: `delay-proxy.ts` (a ~20 line `Bun.listen` TCP relay delaying each chunk 40 ms each way, on ports 61000
  for the engine web port and 61001 for the gateway, bot.env pointed at them) connected and the client logged in, but
  no arm completed. The script is in the session scratchpad only, not committed.

## Budget advice

Assume ticks transfer for flick-style combat. For tick-sensitive pickpocket loops, budget up to ~15-20% more ticks at
400 ms until repeated runs confirm. No latency data: do not budget a latency discount or bonus.
