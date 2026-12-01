---
layout: default
title: Testing
eyebrow: Testing & validation
lede: We took the robot to a real CSU tailgate, placed litter in its path, and counted how many items reached the bag.
permalink: /testing/
---

## Tailgate field test

{% include test-results.html %}

<div class="cols" markdown="1">
<div markdown="1">

### What we changed

- We lowered the ramp 5 mm on site, which took collection from 50% to 85%
- We flipped the conveyor belt rubber-side out to stop slipping and jams
- We redesigned the rear suspension arm after the printed part cracked

### What else the test showed

- **Ramp height is a trade-off.** Set too high, it misses small and crushed items. Set too low, it scrapes the ground.
- **The front casters shimmied** and the frame vibrated on rough ground.
- **People were interested.** People at the tailgate stopped to ask about the robot.

</div>
<div markdown="1">

{% include figure.html src="testing-field-test-robot.jpg" caption="Rubbish Wrangler on pavement during testing." %}

</div>
</div>

## Next steps

- Reshape the ramp to reduce jams, and move the bag inside the frame
- Test on dirt and grass
- Add inline casters, gutter sweepers, headlights and pedestrian lights, and a sealed enclosure
- Build autonomy (LiDAR, cameras, GPS) on the existing architecture
