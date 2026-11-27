# mf-png-squeeze-01-run-20261127

[![make.fun](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/JEPEHHH/mf-png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/JEPEHHH/mf-png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)

png-squeeze-01-run-20261127


---

# png squeeze

Lossless PNG re-packer for eight 1280x720 screenshots. One run reads
/input/<id>/image.png and writes /output/<id>/image.png for every id.

No packages, no network, no clock. Pure Node 22 built-ins only.

How it works: decode the stored RGBA source, inspect which smaller PNG
colour model can hold it exactly (palette, grey, grey+alpha, RGB with a
transparent key, or RGBA), then compare per-row filter strategies and keep
the smallest valid file for each screenshot. Every model's filtered raw
stream is computed once and reused across deflate settings, and only images
with transparency get the wider search, so the whole set stays inside the
60-second wall budget.

Local check:

  MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

Environment variables MAKEFUN_OUTPUT_DIR and MAKEFUN_INPUT_DIR override the
grader's default /output and /input roots.