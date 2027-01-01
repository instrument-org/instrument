# The workspace host's wire

Every procedure on every port between main, the workspace's host process and the windows, generated from `packages/workspace/src/lib/workspace-host/protocol.ts` and the routers the host serves. `pnpm fix` writes it again; `wire-reference.test.ts` fails while it is out of date. [workspace-host.md](workspace-host.md) says what each port is for and why each crossing lives where it does.

## Control port

JSON-RPC 2.0, one connection from main per run of the host, `hello` first (`HostRequestSchema`).

| Method |
| --- |
| `hello` |
| `shutdown` |
| `ping` |
| `start` |

## Main port: the host calls main

88 rows (`MAIN_ROWS`). A `notice` goes one way through the notice lane, `notices.post`, in the order the host said it; the rest are procedures of their own, a `json` one answering its answer's JSON text. Why each lives in main is `WhyInMain` in `protocol.ts`.

| Row | Kind | Why in main |
| --- | --- | --- |
| `services.browser.attach` | stream | electron |
| `services.browser.capture.frame` | call | electron |
| `services.browser.capture.hold` | call | electron |
| `services.browser.capture.printToPDF` | call | electron |
| `services.browser.capture.release` | notice | electron |
| `services.browser.contentBlocking` | call | electron |
| `services.browser.events` | stream | electron |
| `services.browser.getLoadedDocumentUrl` | call | electron |
| `services.browser.humanCheck` | call | electron |
| `services.browser.humanCheckPassed` | call | electron |
| `services.browser.listTargets` | call | electron |
| `services.browser.memoryLevel` | call | electron |
| `services.browser.pageLayout` | call | electron |
| `services.browser.sendCommand` | json | electron |
| `services.browser.setAgentFileRoots` | call | electron |
| `services.browser.tabSound` | call | electron |
| `services.browser.takeTabSoundNews` | call | electron |
| `services.browser.whenTargetDestroyed` | call | electron |
| `services.browser.zoomOutForAgent` | call | electron |
| `services.copier.changes` | stream | shared-limit |
| `services.copier.chatFiles` | stream | shared-limit |
| `services.copier.fetched` | call | shared-limit |
| `services.copier.heldChats` | stream | shared-limit |
| `services.copier.judged` | call | shared-limit |
| `services.copier.look` | call | shared-limit |
| `services.copier.lookAt` | call | shared-limit |
| `services.copier.lookedOnce` | call | shared-limit |
| `services.copier.ownReady` | call | shared-limit |
| `services.copier.removeForGood` | call | shared-limit |
| `services.copier.settled` | call | shared-limit |
| `services.copier.statuses` | stream | shared-limit |
| `services.copier.takeIn` | call | shared-limit |
| `services.copier.takeInOwn` | call | shared-limit |
| `services.files.chooseFolder` | call | person |
| `services.files.driveNames` | call | studio-code |
| `services.files.ensureOutputFolderIcon` | call | studio-code |
| `services.files.macAppAccess` | call | person |
| `services.files.pathOfFileId` | call | studio-code |
| `services.hostSetup.installedApps` | call | studio-code |
| `services.hostSetup.proxyRoute` | call | electron |
| `services.hostSetup.startValues` | call | electron |
| `services.logs.write` | notice | main-store |
| `services.models.accountState.read` | call | secret |
| `services.models.claudeAccount.status` | call | studio-code |
| `services.models.claudeAccount.statusKnown` | call | studio-code |
| `services.models.claudeAccount.usage` | call | studio-code |
| `services.models.getUser` | call | secret |
| `services.models.keyFiles.canSave` | call | electron |
| `services.models.keyFiles.read` | call | electron |
| `services.models.keyFiles.write` | call | electron |
| `services.models.planSignIns.chatGPTRedirectURI` | call | electron |
| `services.models.planSignIns.focusApp` | notice | electron |
| `services.models.planSignIns.openPage` | call | electron |
| `services.models.planSignIns.setup` | call | studio-code |
| `services.models.platformSearchRequest` | call | secret |
| `services.models.storedModelRoutes.read` | call | main-store |
| `services.models.storedModelRoutes.remember` | notice | main-store |
| `services.personData.bookmarks.change` | call | main-store |
| `services.personData.bookmarks.list` | call | main-store |
| `services.personData.browserHasSiteData` | call | electron |
| `services.personData.onChatRemoved` | call | main-store |
| `services.personData.personLocation` | call | secret |
| `services.personData.readBrowserSites` | call | electron |
| `services.personData.readPersonHistory` | call | main-store |
| `services.preferences.appSettings.list` | call | main-store |
| `services.preferences.appSettings.set` | call | main-store |
| `services.printing.pdfOfPage` | call | electron |
| `services.printing.printSilently` | call | electron |
| `services.processes.treeSettled` | notice | shared-limit |
| `services.processes.treeStarted` | notice | shared-limit |
| `services.shell.exited` | call | electron |
| `services.shell.start` | call | electron |
| `services.signInPages.end` | call | electron |
| `services.signInPages.expectPage` | call | electron |
| `services.signInPages.listen` | stream | electron |
| `services.tabHost.guideStepOf` | call | main-store |
| `services.tabHost.isChatInFront` | call | electron |
| `services.tabHost.pages.close` | call | electron |
| `services.tabHost.pages.open` | call | electron |
| `services.tabHost.tabs.act` | call | person |
| `services.tabHost.tabs.read` | call | person |
| `services.tabHost.windowCamera.capture` | call | electron |
| `services.tabHost.windowCamera.frame` | call | electron |
| `services.tabHost.windowCamera.pageShows` | call | electron |
| `services.telemetry.captureException` | notice | electron |
| `services.telemetry.reportUnseenError` | notice | secret |
| `services.trash.move` | call | electron |
| `services.trash.putBack` | call | electron |

## Functions the host answers itself

`mirror` reads the host's copy of main's state (`MainState`); `host` answers from what the host holds or reads of the system itself.

| Function | Answered by |
| --- | --- |
| `apps.appUse` | mirror |
| `apps.connections.change` | host |
| `apps.connections.get` | host |
| `apps.connections.list` | host |
| `apps.connections.remove` | host |
| `apps.forget` | host |
| `apps.getCredentials` | host |
| `apps.macIconStyle` | mirror |
| `apps.oauth.relayRedirectUrl` | host |
| `apps.oauth.relayTokenUrl` | host |
| `apps.oauth.store.clearClientInformation` | host |
| `apps.oauth.store.clearTokens` | host |
| `apps.oauth.store.getClientInformation` | host |
| `apps.oauth.store.getTokens` | host |
| `apps.oauth.store.requireSavable` | host |
| `apps.oauth.store.saveClientInformation` | host |
| `apps.oauth.store.saveRefreshedTokens` | host |
| `apps.oauth.store.saveTokens` | host |
| `apps.saveCredentials` | host |
| `apps.storedFor` | host |
| `browser.getTargetAddress` | mirror |
| `browser.getTargetMeta` | mirror |
| `browser.isGuestAsleep` | mirror |
| `browser.pageSight` | mirror |
| `browser.personInputAt` | mirror |
| `browser.tabsWithSoundNews` | mirror |
| `files.cloudServiceOf` | host |
| `files.finderEntries` | host |
| `files.isDataless` | host |
| `files.isRefusedFile` | host |
| `files.macosPromptOnScreen` | host |
| `files.requestDownload` | host |
| `files.resolveAlias` | host |
| `hosted.isHostedFeatureAvailable` | mirror |
| `hosted.isPlatformSearchForEveryModel` | mirror |
| `hosted.webSearch` | host |
| `models.accountFingerprints` | mirror |
| `models.accountState.lastRead` | mirror |
| `models.allAIProviderConfigs` | mirror |
| `models.claudeAccount.isRead` | mirror |
| `models.defaultModelURI` | host |
| `models.disabledProviderConfigIds` | host |
| `models.getAIProviderConfigs` | mirror |
| `models.imageModelCache.read` | host |
| `models.imageModelCache.write` | host |
| `models.imageModelURI` | host |
| `models.modelCache.read` | host |
| `models.modelCache.write` | host |
| `models.modelRoutes.read` | host |
| `models.modelRoutes.remember` | host |
| `models.modelRoutes.unavailable` | mirror |
| `models.refreshExpiredCredentials` | host |
| `models.replaceRefusedCredential` | host |
| `models.videoModelCache.read` | host |
| `models.videoModelCache.write` | host |
| `models.videoModelURI` | host |
| `preferences.acceptLanguage` | mirror |
| `preferences.isFeatureOn` | mirror |
| `preferences.mayAskForRating` | mirror |
| `preferences.mayKeepHistory` | mirror |
| `preferences.mayOfferFeedback` | mirror |
| `preferences.mayShareActions` | mirror |
| `preferences.programsWithoutSandbox` | mirror |
| `preferences.systemCountry` | mirror |
| `tabHost.tablessPages.list` | mirror |

## Host port: main calls the workspace

76 procedures only main may call, and the 262 of the window port below.

| Procedure | Kind |
| --- | --- |
| `internal.accounts.chatGPTCallback` | call |
| `internal.accounts.check` | call |
| `internal.accounts.connect` | call |
| `internal.accounts.woke` | call |
| `internal.activity.activityCsv` | call |
| `internal.activity.chatDir` | call |
| `internal.activity.chatIds` | call |
| `internal.activity.chatSessions` | call |
| `internal.activity.clearActions` | call |
| `internal.activity.clearOwnActivity` | call |
| `internal.activity.countOwnActivity` | call |
| `internal.activity.deletedChats` | call |
| `internal.activity.readActions` | call |
| `internal.activity.readActionsNewestFirst` | call |
| `internal.activity.recordAction` | call |
| `internal.activity.removeActions` | call |
| `internal.activity.removeOwnActivity` | call |
| `internal.appConnections.namedAppAccounts` | call |
| `internal.appStore.findAppIcon` | call |
| `internal.appStore.listApps` | call |
| `internal.appStore.listServicesToSetUp` | call |
| `internal.appStore.loadApp` | call |
| `internal.apps.accountPicture` | call |
| `internal.apps.appSteps` | call |
| `internal.apps.markSignedOutOfSite` | call |
| `internal.apps.signedInOnSite` | call |
| `internal.browser.live.agentDownloadsFolders` | stream |
| `internal.chatInfo.chatModelURI` | call |
| `internal.chatInfo.chatStartedWithApp` | call |
| `internal.chats.appUse` | call |
| `internal.chats.asksRaisedSince` | call |
| `internal.chats.chatPlaces` | call |
| `internal.chats.chatTitle` | call |
| `internal.chats.deletedChatsStopped` | call |
| `internal.chats.draftMessagesIn` | call |
| `internal.chats.listProjects` | call |
| `internal.chats.openAsks` | call |
| `internal.chats.replyQuestion` | call |
| `internal.chats.workDir` | call |
| `internal.control.bootMigrations.adoptProjectFolders` | call |
| `internal.control.bootMigrations.projectFoldersAdopted` | call |
| `internal.control.bootMigrations.restoreProjectNames` | call |
| `internal.control.bootMigrations.writeDataDirReadme` | call |
| `internal.control.quit.closeBrowserSessions` | call |
| `internal.control.quit.disposeRecords` | call |
| `internal.control.quit.runningJobs` | call |
| `internal.control.quit.stopAgents` | call |
| `internal.control.quit.stopServices` | call |
| `internal.control.start.ensurePythonBase` | call |
| `internal.control.start.linkOfficeIfInstalled` | call |
| `internal.control.start.prepareBundledSkills` | call |
| `internal.control.start.removeUnusedSkillEnvironments` | call |
| `internal.control.start.startRecordArrivals` | stream |
| `internal.control.start.warmShell` | call |
| `internal.debug.crash` | call |
| `internal.debug.hold` | call |
| `internal.debug.replaceDefaultModel` | call |
| `internal.events.agent` | stream |
| `internal.events.recordChanges` | stream |
| `internal.files.keepWatchesClosed` | stream |
| `internal.inbox.post` | call |
| `internal.models.forgetTurnedOff` | call |
| `internal.privateChats.live` | stream |
| `internal.projects.createProject` | call |
| `internal.projects.projectDetails` | call |
| `internal.projects.updateProject` | call |
| `internal.schedules.hasRunOwed` | call |
| `internal.schedules.listChats` | call |
| `internal.schedules.runNews` | call |
| `internal.schedules.start` | call |
| `internal.settings.followMoves` | call |
| `internal.settings.sandboxOff` | call |
| `internal.settings.simulateSandboxOff` | call |
| `internal.tray.computerName` | call |
| `internal.tray.hasOtherComputers` | call |
| `internal.tray.view` | stream |

### Inbox messages

What main tells the host one way, in numbered batches through `internal.inbox.post` (`INBOX`).

| Message | Before the start | Each run |
| --- | --- | --- |
| `accountSignedIn` | untilStarted | once |
| `applyServedAppCatalog` | wait | again |
| `applyServedModelSettings` | wait | again |
| `lookAgainAtBundledMacApps` | drop | once |
| `mainState` | wait | first |
| `mainStateChanged` | wait | covered |
| `noteConnection` | wait | again |
| `notePageDownload` | untilStarted | once |
| `notePageFollowedLink` | drop | once |
| `notePageKept` | drop | once |
| `notePageOpenedTab` | untilStarted | once |
| `notePageRefusedPicker` | drop | once |
| `notePersonUsedTab` | untilStarted | once |
| `programSearchPath` | wait | once |
| `scheduledChatsResume` | drop | once |
| `setWorkspaceInFront` | wait | again |
| `videoProviderConnected` | drop | once |

## Window ports: a window calls the workspace

262 procedures, served to each window on a port of its own and to main on the host port.

| Procedure | Kind |
| --- | --- |
| `workspace.activity.byId` | call |
| `workspace.activity.list` | call |
| `workspace.apps.addConnection` | call |
| `workspace.apps.addSite` | call |
| `workspace.apps.addToSetUp` | call |
| `workspace.apps.allow` | call |
| `workspace.apps.allowKeyHosts` | call |
| `workspace.apps.askPermission` | call |
| `workspace.apps.cancelOAuth` | call |
| `workspace.apps.catalogByMeaning` | call |
| `workspace.apps.disconnect` | call |
| `workspace.apps.dismiss` | call |
| `workspace.apps.dropToSetUp` | call |
| `workspace.apps.inspect` | call |
| `workspace.apps.live.list` | stream |
| `workspace.apps.live.permissions` | stream |
| `workspace.apps.live.signInsOn` | stream |
| `workspace.apps.packagePublished` | call |
| `workspace.apps.read` | call |
| `workspace.apps.remove` | call |
| `workspace.apps.rename` | call |
| `workspace.apps.replaceCredential` | call |
| `workspace.apps.serverSigner` | call |
| `workspace.apps.setCredential` | call |
| `workspace.apps.setLook` | call |
| `workspace.apps.setUp` | call |
| `workspace.apps.siteInsteadOfKey` | call |
| `workspace.apps.startOAuth` | call |
| `workspace.apps.steps` | call |
| `workspace.apps.switchWay` | call |
| `workspace.apps.test` | call |
| `workspace.bookmarks.markUndone` | call |
| `workspace.browser.live.agentActivity` | stream |
| `workspace.browser.live.inUse` | stream |
| `workspace.browser.showPage` | call |
| `workspace.chatgptAccount.cancelSignIn` | call |
| `workspace.chatgptAccount.live.status` | stream |
| `workspace.chatgptAccount.setName` | call |
| `workspace.chatgptAccount.signIn` | call |
| `workspace.chatgptAccount.signOut` | call |
| `workspace.chats.agentStatus.aliveAgentCount` | call |
| `workspace.chats.agentStatus.aliveChatCount` | call |
| `workspace.chats.answerQuestion` | call |
| `workspace.chats.archive` | call |
| `workspace.chats.askAgain` | call |
| `workspace.chats.backgroundProcesses.events.changed` | stream |
| `workspace.chats.backgroundProcesses.list` | call |
| `workspace.chats.backgroundProcesses.stop` | call |
| `workspace.chats.backgroundProcesses.stopAll` | call |
| `workspace.chats.branch` | call |
| `workspace.chats.byId` | call |
| `workspace.chats.cardEdit` | call |
| `workspace.chats.changeSchedule` | call |
| `workspace.chats.computer` | call |
| `workspace.chats.declineSignIn` | call |
| `workspace.chats.delete` | call |
| `workspace.chats.discard` | call |
| `workspace.chats.ensure` | call |
| `workspace.chats.errorsForAgent` | call |
| `workspace.chats.feedbackPicture` | call |
| `workspace.chats.fileVersions` | call |
| `workspace.chats.files.computersHolding` | call |
| `workspace.chats.files.handedOver` | call |
| `workspace.chats.files.hostPaths` | call |
| `workspace.chats.findMessages` | call |
| `workspace.chats.info` | call |
| `workspace.chats.live.activity` | stream |
| `workspace.chats.live.asks` | stream |
| `workspace.chats.live.cardEdits` | stream |
| `workspace.chats.live.cardStates` | stream |
| `workspace.chats.live.deletions` | stream |
| `workspace.chats.live.files` | stream |
| `workspace.chats.live.folders` | stream |
| `workspace.chats.live.info` | stream |
| `workspace.chats.live.leftOpen` | stream |
| `workspace.chats.live.nextMessages` | stream |
| `workspace.chats.live.ratedReplies` | stream |
| `workspace.chats.live.rows` | stream |
| `workspace.chats.live.signIn` | stream |
| `workspace.chats.live.taskTitles` | stream |
| `workspace.chats.live.tasks` | stream |
| `workspace.chats.live.ticks` | stream |
| `workspace.chats.live.turnElsewhere` | stream |
| `workspace.chats.live.undoOffer` | stream |
| `workspace.chats.live.unfinishedRuns` | stream |
| `workspace.chats.live.untoldEdits` | stream |
| `workspace.chats.live.usageSummary` | stream |
| `workspace.chats.live.videosInTheMaking` | stream |
| `workspace.chats.markdown` | call |
| `workspace.chats.moveTurn` | call |
| `workspace.chats.ofSession` | call |
| `workspace.chats.rateReply` | call |
| `workspace.chats.read` | call |
| `workspace.chats.rename` | call |
| `workspace.chats.restoreFileVersion` | call |
| `workspace.chats.retitle` | call |
| `workspace.chats.runHere` | call |
| `workspace.chats.runMissed` | call |
| `workspace.chats.runScheduleNow` | call |
| `workspace.chats.scheduledModels` | call |
| `workspace.chats.sendPrompt` | call |
| `workspace.chats.session` | call |
| `workspace.chats.setComputer` | call |
| `workspace.chats.setModel` | call |
| `workspace.chats.setProject` | call |
| `workspace.chats.settleFeedbackOffer` | call |
| `workspace.chats.settleRatingCard` | call |
| `workspace.chats.skipUnfinished` | call |
| `workspace.chats.star` | call |
| `workspace.chats.startMovedTurn` | call |
| `workspace.chats.state` | call |
| `workspace.chats.tasks` | call |
| `workspace.chats.tick` | call |
| `workspace.chats.unarchive` | call |
| `workspace.chats.undoChanges` | call |
| `workspace.chats.undoDelete` | call |
| `workspace.chats.undoReplyFiles` | call |
| `workspace.chats.undoableReplies` | call |
| `workspace.chats.unread` | call |
| `workspace.computer.describe` | call |
| `workspace.computer.drives` | call |
| `workspace.computer.freeSpace` | call |
| `workspace.computer.iCloudApp` | call |
| `workspace.computer.list` | call |
| `workspace.computer.live.list` | stream |
| `workspace.computer.live.volumes` | stream |
| `workspace.computer.locate` | call |
| `workspace.computer.places` | call |
| `workspace.computer.titles` | call |
| `workspace.debug.runBash` | call |
| `workspace.decision.ask` | call |
| `workspace.decision.available` | call |
| `workspace.devices.inUseElsewhere` | call |
| `workspace.devices.live` | stream |
| `workspace.devices.notices` | stream |
| `workspace.devices.phoneInUse` | call |
| `workspace.devices.running` | stream |
| `workspace.devices.workHere` | stream |
| `workspace.dismissals.live.list` | stream |
| `workspace.dismissals.set` | call |
| `workspace.grokAccount.cancelSignIn` | call |
| `workspace.grokAccount.checkSubscription` | call |
| `workspace.grokAccount.live.status` | stream |
| `workspace.grokAccount.setName` | call |
| `workspace.grokAccount.signIn` | call |
| `workspace.grokAccount.signOut` | call |
| `workspace.imageModels.list` | call |
| `workspace.imageModels.live.list` | stream |
| `workspace.imageModels.live.modelURI` | stream |
| `workspace.imageModels.live.reset` | stream |
| `workspace.imageModels.setModelURI` | call |
| `workspace.instructions.create` | call |
| `workspace.instructions.file` | call |
| `workspace.memory.forget` | call |
| `workspace.memory.live.list` | stream |
| `workspace.memory.locate` | call |
| `workspace.memory.putBack` | call |
| `workspace.memory.setCleanUpSince` | call |
| `workspace.memory.setWeeklyUpdates` | call |
| `workspace.memory.sources` | call |
| `workspace.memory.undoChanges` | call |
| `workspace.message.create` | call |
| `workspace.message.find` | call |
| `workspace.message.list` | call |
| `workspace.message.live.feed` | stream |
| `workspace.message.live.whole` | stream |
| `workspace.message.older` | call |
| `workspace.message.sentFromDraft` | call |
| `workspace.message.version` | call |
| `workspace.models.list` | call |
| `workspace.models.live.claudeUsage` | stream |
| `workspace.models.live.defaultModelChoice` | stream |
| `workspace.models.live.defaultModelURI` | stream |
| `workspace.models.live.list` | stream |
| `workspace.models.live.storedDefaultModelURI` | stream |
| `workspace.models.readClaudeUsage` | call |
| `workspace.models.setDefaultModelURI` | call |
| `workspace.permissions.allowThroughProtection` | call |
| `workspace.permissions.answer` | call |
| `workspace.permissions.cloudFolders` | call |
| `workspace.permissions.declineAll` | call |
| `workspace.permissions.dismiss` | call |
| `workspace.permissions.events.changed` | stream |
| `workspace.permissions.get` | call |
| `workspace.permissions.macos` | call |
| `workspace.permissions.missingFolders` | call |
| `workspace.permissions.removeApp` | call |
| `workspace.permissions.removeFolder` | call |
| `workspace.permissions.reset` | call |
| `workspace.permissions.retry` | call |
| `workspace.permissions.setApp` | call |
| `workspace.permissions.setDangerouslyAllowEveryFolder` | call |
| `workspace.permissions.setFolder` | call |
| `workspace.permissions.setLocation` | call |
| `workspace.permissions.setPlace` | call |
| `workspace.printing.answer` | call |
| `workspace.printing.cancel` | call |
| `workspace.printing.pdf` | call |
| `workspace.printing.preview` | call |
| `workspace.printing.printedFile` | call |
| `workspace.printing.printer` | call |
| `workspace.printing.printers` | call |
| `workspace.projects.create` | call |
| `workspace.projects.createInstructions` | call |
| `workspace.projects.events.changed` | stream |
| `workspace.projects.get` | call |
| `workspace.projects.list` | call |
| `workspace.projects.restore` | call |
| `workspace.projects.retire` | call |
| `workspace.projects.undoChanges` | call |
| `workspace.projects.update` | call |
| `workspace.providerConfig.create` | call |
| `workspace.providerConfig.credits` | call |
| `workspace.providerConfig.disabled` | call |
| `workspace.providerConfig.list` | call |
| `workspace.providerConfig.live.disabled` | stream |
| `workspace.providerConfig.live.list` | stream |
| `workspace.providerConfig.remove` | call |
| `workspace.providerConfig.setEnabled` | call |
| `workspace.providerConfig.update` | call |
| `workspace.session.contextBreakdown` | call |
| `workspace.session.contextText` | call |
| `workspace.session.contextTokens` | call |
| `workspace.session.continueAfterClose` | call |
| `workspace.session.editWhenDone` | call |
| `workspace.session.giveBack` | call |
| `workspace.session.live.contextBreakdown` | stream |
| `workspace.session.live.contextTokens` | stream |
| `workspace.session.removeWhenDone` | call |
| `workspace.session.run` | call |
| `workspace.session.sendQueuedNow` | call |
| `workspace.session.sendWhenDoneNow` | call |
| `workspace.session.stop` | call |
| `workspace.session.stopAndSend` | call |
| `workspace.session.stopOnClose` | call |
| `workspace.session.undoSend` | call |
| `workspace.settings.live.suggestNextMessage` | stream |
| `workspace.settings.setSuggestNextMessage` | call |
| `workspace.settings.undoChanges` | call |
| `workspace.settings.values` | call |
| `workspace.skill.broken` | call |
| `workspace.skill.events.changed` | stream |
| `workspace.skill.folder` | call |
| `workspace.skill.list` | call |
| `workspace.skill.loadFolder` | call |
| `workspace.skill.skippedFolders` | call |
| `workspace.storage.invalidFolders.list` | call |
| `workspace.storage.invalidFolders.trash` | call |
| `workspace.storage.live.recordsSync` | stream |
| `workspace.storage.location` | call |
| `workspace.storage.office.get` | call |
| `workspace.storage.office.remove` | call |
| `workspace.storage.workingFiles.events.changed` | stream |
| `workspace.storage.workingFiles.list` | call |
| `workspace.storage.workingFiles.putBack` | call |
| `workspace.storage.workingFiles.trash` | call |
| `workspace.videoModels.list` | call |
| `workspace.videoModels.live.list` | stream |
| `workspace.videoModels.live.modelURI` | stream |
| `workspace.videoModels.live.reset` | stream |
| `workspace.videoModels.setModelURI` | call |
| `workspace.window.ensure` | call |
