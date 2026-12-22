# The video model is a setting

Status: done.

## Why

Someone who pays for Grok, or has a key with Google, xAI, OpenRouter or Vercel AI Gateway, can already make videos there. A chat makes them on those connections the way it makes images, with a [video model](image-model-setting.md) in Settings beside the image model.

## What it is

- **Video model** in Settings › AI providers, under Image model and shown only once something connected makes videos. It uses the image model's code for everything that is the same: the first pick, the reset when its connection is removed, the picker over the connections that make it, and Add a provider, which lists only what makes videos and ends on choosing the model. It has its own file, `video-model.json` in the workspace's machine folder.
- **`generate_video`** starts a video and answers at once. The agent never waits on it: the chat hears when it is done.
- **The job file**, `video-jobs.json` in the machine folder, holds every video under way. A job is written before the provider is asked, so a quit or a crash never loses a video that was started: the next launch goes on checking, and one whose answer never arrived is told of as unknown.
- **A connection made later** wakes the chats waiting on one. While a window has Add a video provider open, main holds that wake (`video-provider-watch.ts`), so the chat carries on with the model chosen there; closing the sheet, or the window going away, lets it go.
- **The way in** when nothing makes videos is the link in the agent's reply, `instrument://settings/video-model`, which opens Add a video provider over Settings.
- **The defaults** are the best model each connection has that takes a starting picture, about six seconds at 720p. A cheaper, weaker one is listed and never picked by the app.

## Rules

- A video is never asked for twice by the app. A failure is told to the person in the provider's words with a link to the setting, and nothing moves to another provider.
- A finished video never overwrites a file: it takes a free name, or goes to the chat's work folder where its own place can no longer be written.
- The job is dropped only once its note is in the chat's log.

## Not built

- Videos in Instrument's own plans.
- A Videos tab in the composer's model picker.
- Stopping a video under way.
- Longer work in one request: several shots, extending or editing a video.
