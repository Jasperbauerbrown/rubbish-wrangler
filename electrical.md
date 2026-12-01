---
layout: default
title: Electrical & controls
eyebrow: Electrical & controls
lede: A 24 V LiFePO4 system with motor power and logic kept apart, run by a Jetson Orin Nano and two Arduino Nanos.
permalink: /electrical/
---

## Overview

- **Power:** a 24 V, 20 Ah LiFePO4 pack (2 × 10 Ah in parallel) stores about 480 Wh. A 4-hour shift allows up to 120 W of average draw.
- **Isolation:** motor power and logic run on separate branches. Bulk capacitors and a 12 V buck-boost regulator keep the Jetson steady through motor transients.
- **Protection:** every branch is fused, and a hardware E-stop cuts actuator power. A software E-stop or a lost control signal also stops the robot.
- **Control:** an NVIDIA Jetson Orin Nano directs two Arduino Nanos, one for the drivetrain and one for the collection system. Operators drive it by RC or from a web page over the local network.
- **Ready for autonomy:** the architecture already includes GPS, a 2D LiDAR, time-of-flight and ultrasonic sensors, an IMU and two cameras.

## Control architecture

{% include figure.html src="electrical-control-architecture.png" class="pad" caption="The Jetson Orin Nano connects to the drivetrain and collection Arduino Nanos, the core sensors and the user interface." %}

## Power distribution

{% include figure.html src="electrical-core-power.png" class="pad" caption="Core power: the 24 V battery feeds a 12 V buck-boost regulator, then the Jetson, which supplies 5 V, 3.3 V and USB rails for the sensors and controllers." %}

{% include figure.html src="electrical-subsystem-power.png" class="pad narrow" caption="Subsystem power: the battery runs through the E-stop to the BLDC drive-motor drivers and the collection motor driver." %}
