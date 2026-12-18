# Count copies in use without an id

## Context

The app sends no analytics. Its last install id went out with the client analytics in `2c47cdab0`, so the service can't tell how many copies of the app are in use on a day, a week or a month. It can only guess, from how many different platform and version combinations ask for notices.

## Options weighed

- **A lasting install id**, sent with requests and also used against trial abuse. It gives the most detail, but it is an id for the install, the same thing the app removed, and it would follow the copy for as long as it is installed.
- **A daily hash of the IP address and user agent**, made on the server with a code that changes every day. The app wouldn't change, but the privacy policy would have to say the IP address is used, and it gives no weekly or monthly count.
- **A random number the app picks each day.** No IP address, but it is still an id for a day, and it gives no weekly or monthly count.
- **No id at all**, the way [Brave's usage ping](https://github.com/brave/brave-browser/wiki/Brave%E2%80%99s-Capture-of-Usage-Data) counts its users. The app remembers the last day it counted, and its first notices check of a day says so. That check also says when it is the first of the week, the month, or ever. Firefox's daily usage ping, Homebrew and Vivaldi count in similar ways.

## Choice

No id. The first notices check of each UTC day adds `daily=1`, plus `weekly=1`, `monthly=1` or `new=1` when it is also the first of its week, its month or ever, and when the app's data folder was made: `installed=YYYY-MM`, the month, and `installed_week=YYYY-MM-DD`, the Monday of that week (Brave's `woi`), every day, plus `installed_day=YYYY-MM-DD`, the day itself, during the copy's first 30 days only (Brave's `dtoi`). Later checks that day add nothing.

## Why

Each copy sets each flag at most once a period, so counting checks with a flag set counts copies in use, for a day, a week and a month. Nothing in a check tells one copy from another, so nothing can follow a copy from one day to the next. The privacy policy says this in one sentence, and the request is the notices check the app already makes. The app stores one date, in the notices store (`apps/studio/src/electron-main/stores/machine/notices.ts`), and `apps/studio/src/electron-main/lib/notices.ts` sets the flags.

The count can't show whether a given copy came back, so retention is by group, the way Brave computes it: day-N retention, up to day 14, is the checks on day N naming an install day, over the `new=1` checks on that day; after the first 30 days, retention is by install week. At a few dozen copies a week, an install day and a platform can be a single copy, which is why the day stops after 30 days. The count also says where copies are, by area: `US`, or the continent Cloudflare puts a check on anywhere else. The API names it from Cloudflare's own fields and hands only that to the reports Worker, so no country is stored. Brave keeps a country only where it has 1,000 users or more, a bar no country but the US meets for us, so continents keep every group large until one country has a crowd of its own.

Anyone can send a check by hand, so the count is reliable only as long as nobody bothers to fake it, which is true of any count we could build.
