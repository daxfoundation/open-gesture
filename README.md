# open-gesture

Teach a web page your own hand gestures by showing them a few times. It runs in the browser on your device. It has no server and sends nothing.

Most gesture code knows a fixed list: thumb up, peace sign, fist. This one learns yours, so your gestures don't have to look like anybody else's.

## Try it

```sh
node demo/serve.mjs      # then open http://localhost:8080/demo/
```

Start the camera, name a gesture, tap "Teach a hold" or "Teach a movement", and show it. Five times works better than once.

## Use it

```js
import { createCapture, createTeacher } from './index.js';

const teacher = createTeacher({ storage: localStorage });
const camera = createCapture({
  numHands: 1,
  onFrame(frame) {
    const e = teacher.push(frame);
    if (e?.type === 'gesture') console.log(e.name, e.why);   // "lamp on", "0.08 from your lamp on (limit 0.24)"
  },
});
await camera.start();

teacher.record('lamp on', 'still');       // the next shape you hold is an example
teacher.record('next song', 'moving');    // the next movement you make is an example
```

When a hand is too far from everything you taught, nothing happens. When two gestures look alike, it says so instead of guessing.

## What is in it

| File | What it does |
|---|---|
| `src/teach.js` | Your own gestures, from a few examples: shapes you hold and movements you make |
| `src/capture/` | Camera to 21 points per hand, with the model off the main thread. Also plays back recordings |
| `src/smooth.js` | Takes the shake out, and stops one gesture from firing twice |
| `src/learner.js` | Starts from a built-in set of gestures and adapts to one person from what they do, say and undo (English, French, Spanish) |
| `src/pack.js`, `src/pack-compose.js` | Gesture packs: small JSON files you can check, share and join |

No file needs another package. The camera part downloads MediaPipe's hand model the first time.

## What leaves the device

Nothing you do. No file here can send data, and a test fails if one ever could. The demo page also tells the browser to refuse every connection except the hand model's two download addresses. Those two (jsDelivr and Google storage) see that a browser fetched a file, like any website does. To avoid that too, host the files yourself and pass `modelBase`.

**MediaPipe is pinned to 0.10.14 on purpose.** From 1.0.0 on, MediaPipe sends usage numbers to Google. Its own notice says it doesn't send your pictures, and that you must get your users' consent for the numbers. We ran 1.5.0 and saw it post to `odml.pa.googleapis.com`. We ran 0.10.14 and saw nothing. Please don't raise the version without reading that notice.

**What is kept:** the gestures you teach are points from your hand, so treat them as personal. They stay in the storage you pass in until you call `forget()` or `forgetAll()`. The learner also keeps the words you give it. Its `snapshot()` makes a copy for you; what you do with that is up to you.

## How well it works

`npm run bench` tests it on 4,787 real hands and on real finger movements, both recorded by another project:

| Examples you show | Hand shape recognized | Wrong gesture | A shape you never taught fires |
|---|---|---|---|
| 1 | 34 % | 1 % | 1 % |
| 3 | 64 % | 1 % | 2 % |
| 5 | 75 % | 2 % | 4 % |
| 10 | 86 % | 2 % | 7 % |

Movements are harder. A circle was recognized 51 % of the time after 5 examples and 95 % after 30, and clockwise was never taken for counterclockwise.

The hands are single pictures of hands turned every which way, so it is a hard test. We set the limits while looking at the same data, and it comes from few people. It would rather miss a gesture than do the wrong thing.

## What it can't do yet

- It has been tried in a browser with photos of hands in front of a stand-in camera, not yet with many people on many phones.
- Teaching uses one hand. A movement is the path of the palm; the fingers don't count while it moves.
- A pack's numbers are checked, but the learner doesn't load a pack by itself yet.
- It is not made for anything where a missed gesture could hurt somebody.

Tests: `npm test`. Whose work this stands on: [CREDITS.md](CREDITS.md).

## Licence

Apache 2.0, see [LICENSE](LICENSE). Copyright 2026 DAX Foundation.
