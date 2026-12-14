# Auto-land proof

This file exists to prove the review-to-deployed conveyor end to end: a card carrying
`AUTO-LAND: yes` and `BRANCH:` is gated, merged, pushed, watched through CI, deployed and live-verified
without a human in the loop. It carries no application change on purpose — the only thing under test is
the conveyor itself.
