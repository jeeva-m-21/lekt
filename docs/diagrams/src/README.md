# Diagram sources

Regenerate the README images (needs Python 3 with matplotlib and Google Chrome):

```bash
cd docs/diagrams/src
python3 build_arch.py                  # → ../architecture.svg (animated, fonts embedded)
google-chrome --headless=new --hide-scrollbars --window-size=1800,1060 --force-device-scale-factor=2 \
  --virtual-time-budget=1200 --screenshot="$PWD/../architecture.png" "file://$PWD/../architecture.svg"
python3 build_metrics.py               # → ../metrics.png
```

Numbers in `build_metrics.py` and the bottom strip of `build_arch.py` must come from real
measurements (README "In numbers"). Brand icons: [Simple Icons](https://simpleicons.org) v16.40.0
(CC0), colours in `colors.json`. Fonts: the app's Newsreader and Plus Jakarta Sans.
