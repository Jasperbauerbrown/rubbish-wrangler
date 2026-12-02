---
layout: default
title: Simulator
eyebrow: Try it yourself
lede: Drive a simulated Rubbish Wrangler around a field, pick up litter, and watch the sensors that will make future autonomy possible.
permalink: /simulator/
description: An in-browser simulator of the Rubbish Wrangler litter robot with drive controls, litter collection and sensor views.
---

This is a **simulation**. It runs entirely in your browser and shows the sensors we plan to use for autonomy: a 2D LiDAR, time-of-flight and ultrasonic rangefinders, an IMU, GPS and cameras. It is not live data from the robot. The field, obstacles and litter are made up, but the frame size (0.7 m by 0.9 m), the 0.5 m collection width and the 36 V, 13 Ah lithium-ion battery match the real build.

<style>
  .sim-frame { width: 100%; height: 80vh; min-height: 560px; max-height: 1000px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--card); display: block; }
  .sim-links { margin: 10px 0 0; }
  @media (max-width: 700px) { .sim-frame { height: 88vh; min-height: 520px; } }
</style>

<iframe class="sim-frame" src="{{ '/simulator/app/' | relative_url }}" title="Rubbish Wrangler simulator" allow="gamepad; fullscreen" loading="lazy"></iframe>
<p class="sim-links"><a href="{{ '/simulator/app/' | relative_url }}">Open full screen</a></p>

## How to drive

- **Keyboard:** WASD or the arrow keys. Click the simulator once first so it receives the keys.
- **Touch:** use the on-screen joystick.
- **Gamepad:** push the left stick.
- **Collect litter:** turn on the sweeper and the conveyor (or press *Start collecting*), then drive forward so items pass through the intake at the front. If the conveyor is off, items jam until you start it.
- **E-stop:** press it, release it, then unlock it in software before the robot will drive again.
- **Map overlay:** switch the LiDAR rays, ultrasonic cones and time-of-flight beams on or off above the map.
