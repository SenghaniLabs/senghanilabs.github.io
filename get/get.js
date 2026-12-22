"use strict";
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
location.replace(apple ? "../#waitlist" : "https://play.google.com/apps/testing/com.senghanilabs.health");
