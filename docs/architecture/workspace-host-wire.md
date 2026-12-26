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

110 rows (`MAIN_ROWS`). A `notice` goes one way through the notice lane, `notices.post`, in the order the host said it; the rest are procedures of their own, a `json` one answering its answer's JSON text. Why each lives in main is `WhyInMain` in `protocol.ts`.

| Row | Kind | Why in main |
| --- | --- | --- |
| `config.answerTabAsk` | call | person |
| `config.approximateLocation` | call | secret |
| `config.apps.connections.get` | call | secret |
| `config.apps.connections.list` | call | secret |
| `config.apps.connections.remove` | call | secret |
| `config.apps.connections.set` | call | secret |
| `config.apps.forget` | call | secret |
| `config.apps.getCredentials` | call | secret |
| `config.apps.oauth.store.clearClientInformation` | call | secret |
| `config.apps.oauth.store.clearTokens` | call | secret |
| `config.apps.oauth.store.clearTransient` | call | secret |
| `config.apps.oauth.store.getClientInformation` | call | secret |
| `config.apps.oauth.store.getCodeVerifier` | call | secret |
| `config.apps.oauth.store.getState` | call | secret |
| `config.apps.oauth.store.getTokens` | call | secret |
| `config.apps.oauth.store.saveClientInformation` | call | secret |
| `config.apps.oauth.store.saveCodeVerifier` | call | secret |
| `config.apps.oauth.store.saveState` | call | secret |
| `config.apps.oauth.store.saveTokens` | call | secret |
| `config.apps.storedFor` | call | secret |
| `config.appSettings.list` | call | main-store |
| `config.appSettings.set` | call | main-store |
| `config.browser.capture.frame` | call | electron |
| `config.browser.capture.hold` | call | electron |
| `config.browser.capture.printToPDF` | call | electron |
| `config.browser.capture.release` | notice | electron |
| `config.browser.capture.screencastFrame` | call | electron |
| `config.browser.closeTarget` | call | electron |
| `config.browser.contentBlocking` | call | electron |
| `config.browser.createTarget` | call | electron |
| `config.browser.discardTarget` | call | electron |
| `config.browser.events` | stream | electron |
| `config.browser.getLoadedDocumentUrl` | call | electron |
| `config.browser.humanCheck` | call | electron |
| `config.browser.humanCheckPassed` | call | electron |
| `config.browser.listTargets` | call | electron |
| `config.browser.loadPage` | call | electron |
| `config.browser.memoryLevel` | call | electron |
| `config.browser.noteRestore` | notice | electron |
| `config.browser.pageLayout` | call | electron |
| `config.browser.sendCommand` | json | electron |
| `config.browser.setAgentFileRoots` | call | electron |
| `config.browser.sleepGuest` | notice | electron |
| `config.browser.stopScreencast` | notice | electron |
| `config.browser.tabSound` | call | electron |
| `config.browser.takeTabSoundNews` | call | electron |
| `config.browser.whenTargetDestroyed` | call | electron |
| `config.browser.zoomOutForAgent` | call | electron |
| `config.browserHasSiteData` | call | electron |
| `config.captureException` | notice | electron |
| `config.defaultModelURI` | call | main-store |
| `config.draftReleased` | notice | main-store |
| `config.draftSent` | notice | main-store |
| `config.driveNames` | call | studio-code |
| `config.ensureOutputFolderIcon` | call | studio-code |
| `config.getUser` | call | secret |
| `config.guideStepOf` | call | electron |
| `config.hostedLimiter.acquire` | call | shared-limit |
| `config.hostedLimiter.release` | notice | shared-limit |
| `config.imageModelCache.write` | notice | main-store |
| `config.imageModelURI` | call | main-store |
| `config.lookUpSentLinkTitles` | notice | main-store |
| `config.macAppAccess` | call | person |
| `config.modelCache.write` | notice | main-store |
| `config.modelRoutes.remember` | notice | main-store |
| `config.noteHostedRefusal` | notice | secret |
| `config.noteReportedContextLength` | notice | main-store |
| `config.noteReportedFastMode` | notice | main-store |
| `config.platformSearchRequest` | call | secret |
| `config.printing.pdfOfPage` | call | electron |
| `config.printing.printSilently` | call | electron |
| `config.putBackFromTrash` | call | electron |
| `config.readBrowserSites` | call | electron |
| `config.readPersonHistory` | call | main-store |
| `config.refreshExpiredCredentials` | call | secret |
| `config.replaceRefusedCredential` | call | secret |
| `config.reportPlatformRefusal` | notice | secret |
| `config.reportUnseenError` | notice | secret |
| `config.tablessPages.backToNoGroup` | notice | main-store |
| `config.tablessPages.keep` | notice | main-store |
| `config.trashItem` | call | electron |
| `config.trashItemUndoably` | call | electron |
| `config.videoModelCache.write` | notice | main-store |
| `config.videoModelURI` | call | main-store |
| `config.windowCamera.capture` | call | electron |
| `config.windowCamera.frame` | call | electron |
| `config.windowCamera.pageShows` | call | electron |
| `services.copier.changes` | stream | shared-limit |
| `services.copier.chatFiles` | stream | shared-limit |
| `services.copier.chatPutBack` | call | shared-limit |
| `services.copier.chatTrashed` | call | shared-limit |
| `services.copier.fetched` | call | shared-limit |
| `services.copier.heldChats` | stream | shared-limit |
| `services.copier.judged` | call | shared-limit |
| `services.copier.look` | call | shared-limit |
| `services.copier.lookedOnce` | call | shared-limit |
| `services.copier.ownReady` | call | shared-limit |
| `services.copier.settled` | call | shared-limit |
| `services.copier.statuses` | stream | shared-limit |
| `services.copier.takeIn` | call | shared-limit |
| `services.copier.takeInOwn` | call | shared-limit |
| `services.hostSetup.installedApps` | call | studio-code |
| `services.hostSetup.proxyRoute` | call | electron |
| `services.hostSetup.startValues` | call | electron |
| `services.layoutMarks.write` | call | main-store |
| `services.logs.write` | notice | main-store |
| `services.processes.treeSettled` | notice | shared-limit |
| `services.processes.treeStarted` | notice | shared-limit |
| `services.shell.exited` | call | electron |
| `services.shell.start` | call | electron |

## Functions of the workspace config the host answers itself

`mirror` reads the host's copy of main's state (`MainState`); `host` answers from what the host holds or reads of the system itself.

| Function | Answered by |
| --- | --- |
| `apps.oauth.redirectUrl` | mirror |
| `apps.oauth.relayRedirectUrl` | mirror |
| `apps.oauth.relayTokenUrl` | mirror |
| `browser.getTargetAddress` | mirror |
| `browser.getTargetMeta` | mirror |
| `browser.guestCost` | mirror |
| `browser.isGuestAsleep` | mirror |
| `browser.isGuestBusy` | mirror |
| `browser.isGuestEdited` | mirror |
| `browser.pageTabCount` | mirror |
| `browser.personInputAt` | mirror |
| `browser.tabsWithSoundNews` | mirror |
| `chatTabOf` | mirror |
| `cloudServiceOf` | host |
| `finderEntries` | host |
| `getAIProviderConfigs` | mirror |
| `imageModelCache.read` | mirror |
| `isDataless` | host |
| `isFeatureOn` | mirror |
| `isHostedFeatureAvailable` | mirror |
| `isPlatformSearchForEveryModel` | mirror |
| `isRefusedFile` | host |
| `macosPromptOnScreen` | host |
| `mayKeepHistory` | mirror |
| `mayOfferFeedback` | mirror |
| `mayShareActions` | mirror |
| `maySuggestNextMessage` | mirror |
| `modelCache.read` | mirror |
| `modelRoutes.read` | mirror |
| `modelRoutes.unavailable` | mirror |
| `requestDownload` | host |
| `resolveAlias` | host |
| `tablessPages.list` | mirror |
| `videoModelCache.read` | mirror |
| `webSearch` | host |
| `windowForChat` | mirror |

## Host port: main calls the workspace

130 procedures only main may call, and the 179 of the window port below.

| Procedure | Kind |
| --- | --- |
| `internal.activity.activityCsv` | call |
| `internal.activity.chatDir` | call |
| `internal.activity.chatIds` | call |
| `internal.activity.chatSessions` | call |
| `internal.activity.clearActions` | call |
| `internal.activity.clearOwnActivity` | call |
| `internal.activity.countOwnActivity` | call |
| `internal.activity.deletedChats` | call |
| `internal.activity.memories` | call |
| `internal.activity.readActions` | call |
| `internal.activity.readActionsNewestFirst` | call |
| `internal.activity.recordAction` | call |
| `internal.activity.removeActions` | call |
| `internal.activity.removeOwnActivity` | call |
| `internal.appConnections.checkAppSignIns` | call |
| `internal.appConnections.completeMcpOAuth` | call |
| `internal.appConnections.disconnectApp` | call |
| `internal.appConnections.disconnectWholeApp` | call |
| `internal.appConnections.forgetAccount` | call |
| `internal.appConnections.forgetThenPublish` | stream |
| `internal.appConnections.grokPlanSignedInHere` | call |
| `internal.appConnections.grokPlanSwitchedOnHere` | call |
| `internal.appConnections.namedAppAccounts` | call |
| `internal.appConnections.recordConnection` | call |
| `internal.appConnections.recordHostsAnswered` | call |
| `internal.appSignIns.cancelMcpOAuth` | call |
| `internal.appSignIns.pendingSignIn` | call |
| `internal.appStore.appChanged` | call |
| `internal.appStore.findAppIcon` | call |
| `internal.appStore.listApps` | call |
| `internal.appStore.listServicesToSetUp` | call |
| `internal.appStore.listWays` | call |
| `internal.appStore.loadApp` | call |
| `internal.appStore.readConnection` | call |
| `internal.apps.accountLooks` | call |
| `internal.apps.addAppToWorkspace` | call |
| `internal.apps.addServicesToSetUp` | call |
| `internal.apps.addWay` | call |
| `internal.apps.appListChanges` | stream |
| `internal.apps.appSteps` | call |
| `internal.apps.askMacosForBundledApp` | call |
| `internal.apps.beginMcpOAuth` | call |
| `internal.apps.callMcpTool` | call |
| `internal.apps.computersConnectedOn` | call |
| `internal.apps.connectionsAsMacosSays` | call |
| `internal.apps.dropServiceToSetUp` | call |
| `internal.apps.forgetSharedLook` | call |
| `internal.apps.keyHosts` | call |
| `internal.apps.listMcpTools` | call |
| `internal.apps.nameAppAccount` | call |
| `internal.apps.recordSiteSeen` | call |
| `internal.apps.removeApp` | call |
| `internal.apps.removeLocalServer` | call |
| `internal.apps.renameApp` | call |
| `internal.apps.runAppTest` | call |
| `internal.apps.searchAppCatalogByMeaning` | call |
| `internal.apps.setAccountLook` | call |
| `internal.apps.setUpAgainIfUnreachable` | call |
| `internal.apps.setUpFromDirectory` | call |
| `internal.apps.setUpSite` | call |
| `internal.apps.signInsOn` | call |
| `internal.apps.stepUndoneAfterFailedCall` | call |
| `internal.apps.switchWayIn` | call |
| `internal.browser.isDrivenByWorkingAgent` | call |
| `internal.browser.live.agentActivity` | stream |
| `internal.browser.live.agentDownloadsFolders` | stream |
| `internal.chatInfo.chatModelURI` | call |
| `internal.chatInfo.chatStartedWithApp` | call |
| `internal.chatInfo.waitInChat` | call |
| `internal.chats.appUse` | call |
| `internal.chats.asksRaisedSince` | call |
| `internal.chats.atWork` | stream |
| `internal.chats.chatPlaces` | call |
| `internal.chats.chatTitle` | call |
| `internal.chats.draftMessagesIn` | call |
| `internal.chats.latestTurnReplies` | call |
| `internal.chats.latestTurnText` | call |
| `internal.chats.listProjects` | call |
| `internal.chats.openAsks` | call |
| `internal.chats.workDir` | call |
| `internal.control.bootMigrations.adoptProjectFolders` | call |
| `internal.control.bootMigrations.convertChatSettingsFiles` | call |
| `internal.control.bootMigrations.convertProjectsToProjectFiles` | call |
| `internal.control.bootMigrations.convertWorkspaceChats` | call |
| `internal.control.bootMigrations.makeHeldLegacyProjects` | call |
| `internal.control.bootMigrations.markedWhereNoSettings` | call |
| `internal.control.bootMigrations.migrateWorkspaceLayout` | call |
| `internal.control.bootMigrations.moveMemoriesToFolder` | call |
| `internal.control.bootMigrations.moveProjectFolders` | call |
| `internal.control.bootMigrations.moveProjectsToFolder` | call |
| `internal.control.bootMigrations.moveSkillsToFolder` | call |
| `internal.control.bootMigrations.projectFoldersAdopted` | call |
| `internal.control.bootMigrations.renameChatDatabases` | call |
| `internal.control.bootMigrations.restoreProjectNames` | call |
| `internal.control.bootMigrations.settleKeyFolderCase` | call |
| `internal.control.bootMigrations.settleWorkspaceDb` | call |
| `internal.control.bootMigrations.withholdChats` | call |
| `internal.control.bootMigrations.writeDataDirReadme` | call |
| `internal.control.quit.closeBrowserSessions` | call |
| `internal.control.quit.disposeRecords` | call |
| `internal.control.quit.runningJobs` | call |
| `internal.control.quit.stopAgents` | call |
| `internal.control.quit.stopServices` | call |
| `internal.control.start.ensurePythonBase` | call |
| `internal.control.start.linkOfficeIfInstalled` | call |
| `internal.control.start.prepareBundledSkills` | call |
| `internal.control.start.startRecordArrivals` | stream |
| `internal.debug.crash` | call |
| `internal.debug.hold` | call |
| `internal.events.chatSettles` | stream |
| `internal.events.recordChanges` | stream |
| `internal.events.taskAskOpens` | stream |
| `internal.events.turnEnds` | stream |
| `internal.events.turnEndsElsewhere` | stream |
| `internal.inbox.post` | call |
| `internal.privateChats.live` | stream |
| `internal.projects.createProject` | call |
| `internal.projects.projectDetails` | call |
| `internal.projects.updateProject` | call |
| `internal.schedules.listChats` | call |
| `internal.schedules.liveHasScheduledChats` | stream |
| `internal.schedules.runNow` | call |
| `internal.schedules.runs` | stream |
| `internal.schedules.start` | call |
| `internal.settings.allowProgramsWithoutSandbox` | call |
| `internal.settings.checkAccount` | call |
| `internal.settings.sandboxOff` | call |
| `internal.settings.simulateSandboxOff` | call |
| `internal.tray.computerName` | call |
| `internal.tray.view` | stream |

### Inbox messages

What main tells the host one way, in numbered batches through `internal.inbox.post` (`INBOX`).

| Message | Before the start | Each run |
| --- | --- | --- |
| `accountSignedIn` | drop | once |
| `applyServedAppCatalog` | wait | again |
| `applyServedModelSettings` | wait | again |
| `lookAgainAtBundledMacApps` | drop | once |
| `mainState` | wait | first |
| `mainStateChanged` | wait | covered |
| `noteConnection` | wait | again |
| `notePageDownload` | drop | once |
| `notePageOpenedTab` | drop | once |
| `notePageRefusedPicker` | drop | once |
| `notePersonUsedTab` | drop | once |
| `openTabGuest` | drop | once |
| `programSearchPath` | wait | once |
| `registerTabGuests` | drop | onStart |
| `scheduledChatsResume` | drop | once |
| `setWorkspaceInFront` | wait | again |
| `videoProviderConnected` | drop | once |

## Window ports: a window calls the workspace

179 procedures, served to each window on a port of its own and to main on the host port.

| Procedure | Kind |
| --- | --- |
| `workspace.activity.byId` | call |
| `workspace.activity.list` | call |
| `workspace.bookmarks.markUndone` | call |
| `workspace.browser.close` | call |
| `workspace.browser.live.agentActivity` | stream |
| `workspace.browser.live.inUse` | stream |
| `workspace.browser.live.presence` | stream |
| `workspace.browser.open` | call |
| `workspace.browser.showPage` | call |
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
| `workspace.chats.declineSignIn` | call |
| `workspace.chats.ensure` | call |
| `workspace.chats.feedbackPicture` | call |
| `workspace.chats.fileVersions` | call |
| `workspace.chats.files.computersHolding` | call |
| `workspace.chats.files.hostPaths` | call |
| `workspace.chats.info` | call |
| `workspace.chats.live.activity` | stream |
| `workspace.chats.live.asks` | stream |
| `workspace.chats.live.cardEdits` | stream |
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
| `workspace.chats.live.usageSummary` | stream |
| `workspace.chats.live.videosInTheMaking` | stream |
| `workspace.chats.markdown` | call |
| `workspace.chats.moveTurn` | call |
| `workspace.chats.ofSession` | call |
| `workspace.chats.putBack` | call |
| `workspace.chats.rateReply` | call |
| `workspace.chats.read` | call |
| `workspace.chats.rename` | call |
| `workspace.chats.restoreFileVersion` | call |
| `workspace.chats.retitle` | call |
| `workspace.chats.runHere` | call |
| `workspace.chats.scheduleComputer` | call |
| `workspace.chats.sendPrompt` | call |
| `workspace.chats.session` | call |
| `workspace.chats.setComputer` | call |
| `workspace.chats.setModel` | call |
| `workspace.chats.setProject` | call |
| `workspace.chats.settleFeedbackOffer` | call |
| `workspace.chats.settleRatingCard` | call |
| `workspace.chats.star` | call |
| `workspace.chats.startMovedTurn` | call |
| `workspace.chats.state` | call |
| `workspace.chats.tasks` | call |
| `workspace.chats.tick` | call |
| `workspace.chats.trash` | call |
| `workspace.chats.unarchive` | call |
| `workspace.chats.undoChanges` | call |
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
| `workspace.debug.developerNotes` | call |
| `workspace.debug.runBash` | call |
| `workspace.decision.ask` | call |
| `workspace.decision.available` | call |
| `workspace.devices.inUseElsewhere` | call |
| `workspace.devices.live` | stream |
| `workspace.devices.notices` | stream |
| `workspace.devices.running` | stream |
| `workspace.dismissals.live.list` | stream |
| `workspace.dismissals.set` | call |
| `workspace.instructions.create` | call |
| `workspace.instructions.file` | call |
| `workspace.memory.forget` | call |
| `workspace.memory.live.list` | stream |
| `workspace.memory.locate` | call |
| `workspace.memory.putBack` | call |
| `workspace.memory.setCleanUpSince` | call |
| `workspace.memory.sources` | call |
| `workspace.memory.undoChanges` | call |
| `workspace.message.create` | call |
| `workspace.message.developerNoteBody` | call |
| `workspace.message.find` | call |
| `workspace.message.list` | call |
| `workspace.message.live.developerNotes` | stream |
| `workspace.message.live.feed` | stream |
| `workspace.message.live.whole` | stream |
| `workspace.message.older` | call |
| `workspace.message.sentFromDraft` | call |
| `workspace.message.version` | call |
| `workspace.permissions.allowThroughProtection` | call |
| `workspace.permissions.answer` | call |
| `workspace.permissions.cloudFolders` | call |
| `workspace.permissions.declineAll` | call |
| `workspace.permissions.dismiss` | call |
| `workspace.permissions.get` | call |
| `workspace.permissions.macos` | call |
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
| `workspace.session.sendWhenDoneNow` | call |
| `workspace.session.stop` | call |
| `workspace.session.stopAndSend` | call |
| `workspace.session.stopOnClose` | call |
| `workspace.session.undoSend` | call |
| `workspace.settings.undoChanges` | call |
| `workspace.settings.values` | call |
| `workspace.skill.broken` | call |
| `workspace.skill.events.changed` | stream |
| `workspace.skill.list` | call |
| `workspace.skill.loadFolder` | call |
| `workspace.skill.skippedFolders` | call |
| `workspace.storage.invalidFolders.list` | call |
| `workspace.storage.invalidFolders.trash` | call |
| `workspace.storage.live.recordsSync` | stream |
| `workspace.storage.location` | call |
| `workspace.storage.office.get` | call |
| `workspace.storage.office.remove` | call |
| `workspace.storage.workingFiles.list` | call |
| `workspace.storage.workingFiles.putBack` | call |
| `workspace.storage.workingFiles.trash` | call |
| `workspace.window.ensure` | call |
| `workspace.window.events.tab` | stream |
| `workspace.window.tabDone` | call |
