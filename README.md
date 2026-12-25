# dance-battle

Live scoring for dance competitions in Hong Kong and Taiwan, from 海選 to 冠軍. The interface is in Traditional Chinese.

- **Categories:** one event can hold several, such as 18歲以下, Dancehall Battle and All Style Battle. Each has its own contestants, prelims and bracket, and its own judges. A judge named in two categories is one person with one link.
- **Organiser (one phone):** creates the event, sends each judge a link, sees the live ranking and confirms the top 8 or top 16. The bracket is drawn at random, can be rearranged by tapping two names, and is then made public. The organiser taps the winner of each match.
- **Judges (any number, one phone each):** open their one link, pick a category and enter prelim scores. After that they see the bracket.
- **Audience:** one shareable link showing the qualifiers and the bracket. It refreshes about every 10 seconds, cannot change anything and never contains scores.
- **Ties:** a tie on the cut line is flagged for the organiser to settle.
- **Weak signal:** scores are kept on the phone and sent again when the connection returns.

## Frontend and backend

- **Frontend:** this repository, a static site on GitHub Pages.
- **Backend:** a Firebase Realtime Database, which holds the scores and pushes changes to every phone. Its access rules are in `database.rules.json`. The setup steps are on the start page.

The database address is in `config.js`. To run your own copy, put your own address there. If it is empty, the organiser pastes one when creating an event.

Anyone holding an organiser or judge link can read and change that event, so only send a judge their own link. The audience link is safe to share: it opens a separate copy (`views`) that only the organiser's phone can update.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The page, its look and its buttons |
| `logic.js` | Scoring, ranking and bracket rules |
| `config.js` | The backend address |
| `database.rules.json` | Who can read and write, and which scores are valid |
| `sw.js` | Lets the page reopen without a signal |
| `qrcode.js` | Draws the QR codes ([qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), MIT) |
| `heavy.woff2`, `serif.woff2` | Cut-down Noto CJK fonts (see `fonts-LICENSE.txt`) |

There is no build step. Run the rule tests with `node --test tests/logic.test.js`.

By [@chilinng.select](https://www.threads.com/@chilinng.select)
