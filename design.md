---
layout: default
title: Design
eyebrow: System design
lede: The robot drives over litter instead of reaching for it. Nothing has to be aimed or grasped, so it can clear a whole lot quickly.
permalink: /design/
---

## Explore the model

The full CAD assembly. Spin it around, pull it apart with the exploded view, or click any part to see what it is.

{% include cad-viewer.html %}

## How litter moves through the robot

{% include litter-path.html %}

{% include figure.html src="design-cad-cutaway-litter-path.png" class="pad" caption="Side cutaway showing the front caster, TPU-finger sweeper and ramp, inclined conveyor, and rear hub motor." %}

## Key specs

{% include specs.html %}

## Subsystems

<div class="cols" markdown="1">
<div markdown="1">

### Chassis and structure
The frame is 2020 aluminum extrusion with bolted plates and an electronics shelf. We chose extrusion over a welded
frame because it is modular, quick to change between test sessions, and serviceable with standard tools.

### Drivetrain and suspension
Two rear hub motors give skid steering with no exposed drivetrain. Soft front casters with TPU bushings and a rear
swing-arm suspension keep the ramp at a steady height over uneven ground.

</div>
<div markdown="1">

### Collection: sweeper, ramp and conveyor
One counter-rotating sweeper with a 3D-printed core and flexible TPU fingers covers a 500 mm collection width.
It is belt-driven through HTD 5M pulleys on a 12 mm shaft. These replaced GT2 belts and an 8 mm shaft after belt
slip and shaft flex in bench testing. The ramp height is adjustable, and the inclined conveyor runs on PVC rollers.

### Storage
A trash bag hangs on a foldable holder with a magnetic clamp at the rear, so a full bag can be swapped by hand.

</div>
</div>

## Exploded views

<div class="gallery">
{% include figure.html src="design-exploded-1.png" class="pad" alt="Exploded view of the robot, angle 1" %}
{% include figure.html src="design-exploded-2.png" class="pad" alt="Exploded view of the robot, angle 2" %}
{% include figure.html src="design-exploded-3.png" class="pad" alt="Exploded view of the robot, angle 3" %}
{% include figure.html src="design-exploded-4.png" class="pad" alt="Exploded view of the robot, angle 4" %}
</div>

## How the design evolved

The project started as a sensor-equipped robot arm for parks and trails. Talking with customers moved it to
post-event cleanup, where speed over a large area matters more than precision. That favored a sweeper over an arm.

{% include timeline.html %}

<div class="cols">
{% include figure.html src="evolution-cdr-concept-labeled.png" class="pad" caption="Critical design review concept: enclosed body, two front brushes and a collection basket." %}
{% include figure.html src="design-cad-frame.png" class="pad" caption="As built: an open extrusion frame with a single sweeper and an internal conveyor." %}
</div>

### Changes since the critical design review

- **We added an internal inclined conveyor.** Reviewers pointed out that a sweeper alone could not lift litter into storage reliably.
- **Two brushes became one TPU-finger sweeper.** It is simpler and gives a wider intake.
- **We added suspension and soft casters** to keep the ramp clearance constant on uneven ground.
- **The ramp is now adjustable.** Field testing showed a narrow window between missing small items and scraping the ground.
- **Autonomy, sorting and docking were descoped.** The collection mechanism proved to be the critical risk, so the prototype is teleoperated, with an architecture ready for autonomy.
