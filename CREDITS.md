# Credits

No code from these projects is copied into this one.

- **MediaPipe** (Google, Apache 2.0) finds the 21 points of a hand. It is downloaded when the camera starts, not shipped here. <https://github.com/google-ai-edge/mediapipe>
- **1 Euro Filter** by Géry Casiez, Nicolas Roussel and Daniel Vogel. `src/smooth.js` is written from their paper (CHI 2012, <https://doi.org/10.1145/2207676.2208639>). A test holds it to the numbers their own code gives (`1eurofilter`, BSD 3-Clause). <https://gery.casiez.net/1euro/>
- **fingerpose** by Andreas Schallwig (MIT) describes a hand by its fingers instead of by raw points. `src/teach.js` follows the same idea, with distances learned from your examples instead of written by hand. <https://github.com/andypotato/fingerpose>
- **The $-family of recognizers** ($1, $P, $Q) by Jacob O. Wobbrock, Radu-Daniel Vatavu, Lisa Anthony and colleagues showed that a few examples and plain geometry are enough. We compare paths with dynamic time warping instead, because in the $-family a swipe left and a swipe right look the same. <https://depts.washington.edu/acelab/proj/dollar/>
- **hand-gesture-recognition-mediapipe** by Kazuhito Takahashi, translated by Nikita Kiselov (Apache 2.0). `bench/real-hands.mjs` downloads their recorded hands to test with. <https://github.com/kinivi/hand-gesture-recognition-mediapipe>
