---
layout: default
title: Rubbish Wrangler
hero: true
description: A robot for post-event litter collection. CSU Mechanical Engineering senior design, 2026.
---

## Cleanup after the crowd leaves

Outdoor events leave tons of litter behind, and cleanup falls on small, overworked ground crews.
**Rubbish Wrangler** is a ground robot that does the work of one ground-crew member. It drives over litter
instead of reaching for it, so it can clear a whole field or parking lot quickly.

{% include stats.html items=site.data.project.problem_stats %}

<div class="cols wide-left" markdown="1">
<div markdown="1">

## At a glance

- **Collects** with a 500 mm spinning sweeper, a ramp and an inclined conveyor into a rear trash bag
- **Drives** on two rear hub motors with skid steering, on grass and pavement
- **Runs** on a 36 V, 13 Ah lithium-ion battery
- **Thinks** with an NVIDIA Jetson Orin Nano Super and an Arduino Mega. It is driven by RC or a web interface, with an architecture ready for autonomy
- **Field-tested** at a CSU tailgate, where it collected 85% of litter after one on-site adjustment

</div>
<div markdown="1">

{% include figure.html src="testing-field-test-robot.jpg" caption="Rubbish Wrangler during field testing." %}

</div>
</div>

{% include slideshow.html title="See it in action" %}

## How it works

{% include litter-path.html %}

[Read about the design →]({{ '/design/' | relative_url }})
