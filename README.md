# dance-battle

Live scoring for dance competitions in Hong Kong and Taiwan, from 海選 to 冠軍. The interface is in Traditional Chinese.

- **Prelims:** each judge gives one score, the scores are added up, and the top 8 or top 16 appear straight away. A tie on the cut line is flagged for the organiser to settle.
- **1v1 battles:** the organiser arranges the bracket, each judge taps the winner's name, and the majority wins. A split vote goes to an extra round.
- **Weak signal:** scores are kept on the phone and sent again when the connection returns.

## Two ways to use it

1. **One phone for everything.** Leave the Firebase field empty. Scores stay in that phone's browser only.
2. **Every judge on their own phone.** Paste a Firebase Realtime Database address when creating the event, and each judge gets a QR code. The setup steps are on the start page.

Anyone holding an event's link can read and change that event, so do not share judge links publicly.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The page, its look and its buttons |
| `logic.js` | Scoring, ranking and bracket rules |
| `sw.js` | Lets the page reopen without a signal |
| `qrcode.js` | Draws the QR codes ([qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), MIT) |
| `heavy.woff2`, `serif.woff2` | Cut-down Noto CJK fonts (see `fonts-LICENSE.txt`) |

There is no build step. Run the rule tests with `node --test tests/logic.test.js`.

By [@chilinng.select](https://www.threads.com/@chilinng.select)
