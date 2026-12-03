---
layout: default
title: Electrical & controls
eyebrow: Electrical & controls
lede: A 36 V lithium-ion system with a two-channel E-stop, run by an NVIDIA Jetson Orin Nano Super and an Arduino Mega.
permalink: /electrical/
---

## Overview

- **Power:** a 36 V, 13 Ah lithium-ion e-bike pack stores 481 Wh and runs from 42 V full to 28 V empty. Its battery management system allows 20 A continuous, so the firmware caps combined drive current at 20 A.
- **Two branches:** a 40 A breaker, which is also the main on/off switch, feeds two branches. A fused 12 V branch powers the Jetson, the amber hazard beacon and the LED strip, and stays on when the E-stop is pressed. The 36 V actuator branch runs through the E-stop to a four-circuit fuse box, with one fuse for each motor driver.
- **Motors:** two 36 V BLDC hub motors run on ZS-X11H drivers. The conveyor (two 24 V gearmotors in parallel) and the sweeper (one 24 V gearmotor) run on BTS7960 H-bridges. The firmware caps their PWM duty at about 66% so the 24 V motors see about 24 V on the 36 V rail.
- **Control:** the Jetson runs ROS 2 and sends speed commands over USB serial to an Arduino Mega, which handles the real-time I/O. Operators drive it with a FlySky RC transmitter, which the Mega reads directly, or from a web interface served by the robot. The web interface also shows live telemetry, has a software E-stop and a bench mode, and accepts a gamepad plugged into the device viewing it.
- **Ready for autonomy:** a 2D LiDAR and a GPS module already connect to the Jetson, and a 9-axis IMU connects to the Mega.

## Control and signals

{% include figure.html src="electrical-control-signal.svg" class="pad" caption="The Jetson handles high-level control and sensing. The Arduino Mega reads the RC receiver and IMU and drives the two hub-motor drivers and two H-bridges." %}

## Power distribution

{% include figure.html src="electrical-power-distribution.svg" class="pad" caption="Battery to motors: the 12 V logic branch stays powered when the E-stop is pressed. The 36 V actuator branch is cut by the E-stop and split through one fuse per motor driver." %}

## E-stop and safety

The E-stop has two channels:

1. **Power.** A battery-disconnect switch cuts the 36 V actuator rail. The computers, hazard beacon and lights stay on.
2. **Sense.** A voltage divider after the switch lets the Mega read the rail. If the rail is dead while motion is commanded, the firmware treats it as a fault and disables every output. This catches a blown fuse, a loose terminal or a battery cutoff as well as a pressed E-stop.

Pull-down resistors on every motor-driver logic input keep the drivers off while the Mega boots or resets.

A 1000 µF hold-up capacitor on the 12 V rail keeps the Jetson running when the E-stop is released. Closing the switch charges the motor drivers' input capacitors, and that inrush briefly pulls down the battery voltage. In testing, the 12 V converter's output sagged long enough to shut the Jetson off; the capacitor rides through the dip.

{% include figure.html src="electrical-estop-safety.svg" class="pad" caption="The two-channel E-stop and the fault response of each protection layer." %}
