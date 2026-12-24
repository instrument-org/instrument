# Local models stay behind a provider the person sets up

**Context.** Instrument can use a model running on the person's own computer. Measured on the product's own evals, the model an ordinary computer can run fails a third of the jobs and reports broken work as done, and one that is good enough needs about 24 GB to itself ([local models on common hardware cannot run the product](../findings/local-models-on-common-hardware-cannot-run-the-product.md)).

**Decision.** A local model is something a person opts into by connecting a server they already run, such as Ollama or LM Studio, as a provider. The app doesn't suggest, download or run chat models itself. Setup keeps to one quiet link, shared with API keys.

**Why there.** Setting up that server is the filter. Someone who has installed it, picked a model and given it a window most likely knows what they trade away by switching. A button in the app would reach people who don't, and they would see Instrument failing, not the model.

**What we still owe those people.** The provider works properly: the app reads the server's token counts and window, and warns when the window is too small for a chat.

**When it changes.** We expect to build local models into the core of the product, and expect that to become possible during 2027, either because a stronger model fits consumer hardware or because consumer hardware with enough memory becomes common. The trigger is the measurement, not the date: the finding names the evals to rerun and the bar to pass, and lists what building it in takes.

**Rejected.**

- Building in a one-click download now: the only models that pass need a computer few people have.
- Offering the small model with a warning: a warning doesn't help when the model says the broken work is done.

**Limits.** This covers chat models that drive the agent. A narrow model for one job, such as dictation, is judged on its own.
