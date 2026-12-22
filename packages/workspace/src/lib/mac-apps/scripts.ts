/**
 * The fixed AppleScript the Mail, Notes and Messages apps run, one per tool,
 * shipped with the app. Whatever a call supplies reaches a script only as an
 * `on run argv` value, never as script text.
 */

/**
 * Handlers every script shares, ahead of its own `on run`: the separators
 * (GS between the items of a list inside one field),
 * a date as local `YYYY-MM-DDTHH:MM:SS`, text from a value that may be
 * missing, a list joined, and a list that `argv` carries as its length
 * followed by its items.
 */
const SCRIPT_HELPERS = `property US : character id 31
property RS : character id 30
property GS : character id 29
property FS : character id 28

on two(n)
	return text -2 thru -1 of ("0" & n)
end two

on iso(d)
	if d is missing value then return ""
	return (year of d as text) & "-" & my two((month of d) as integer) & "-" & my two(day of d) & "T" & my two(hours of d) & ":" & my two(minutes of d) & ":" & my two(seconds of d)
end iso

on str(x)
	if x is missing value then return ""
	return x as text
end str

on joined(xs, sep)
	set saved to AppleScript's text item delimiters
	set AppleScript's text item delimiters to sep
	set out to xs as text
	set AppleScript's text item delimiters to saved
	return out
end joined

-- The records, and after FS the places that couldn't be read, where any
-- couldn't, so an answer missing them says it is partial.
on recordsAndFailed(out, failed)
	if (count of failed) is 0 then return my joined(out, RS)
	return my joined(out, RS) & FS & my joined(failed, US)
end recordsAndFailed

on takeList(argv, i)
	set n to (item i of argv) as integer
	set xs to {}
	repeat with k from 1 to n
		set end of xs to item (i + k) of argv
	end repeat
	return {xs, i + n + 1}
end takeList
`;

/** Finding an account, a mailbox and a message, which most of Mail's scripts do. */
const MAIL_HELPERS = `${SCRIPT_HELPERS}
-- What the tools call the mailboxes on this Mac alone, which are Mail's
-- own rather than any account's.
property ON_MY_MAC : "On My Mac"

on accountNamed(theName)
	tell application id "com.apple.mail"
		set theAccounts to every account
		repeat with i from 1 to count of theAccounts
			if name of (item i of theAccounts) is theName then return item i of theAccounts
		end repeat
	end tell
	error number 9001
end accountNamed

-- A mailbox's path in its account, as Clients/Acme, from the mailboxes
-- that hold it. A mailbox on this Mac alone is held by one of class
-- container, and the top one by Mail's own account for them, which has no
-- name.
on mailboxPath(theBox)
	tell application id "com.apple.mail"
		set thePath to name of theBox
		set theChild to theBox
		repeat 20 times
			try
				set theParent to container of theChild
				set parentClass to (class of theParent) as text
				if parentClass is not "mailbox" and parentClass is not "container" then exit repeat
				set parentName to name of theParent
			on error
				exit repeat
			end try
			if thePath does not start with (parentName & "/") then set thePath to parentName & "/" & thePath
			set theChild to theParent
		end repeat
	end tell
	return thePath
end mailboxPath

-- The mailboxes of the account named, or of On My Mac.
on boxesOf(accountName)
	tell application id "com.apple.mail"
		if accountName is ON_MY_MAC then return every mailbox
		return every mailbox of (my accountNamed(accountName))
	end tell
end boxesOf

-- The name of the account a mailbox is in, or On My Mac for one in none.
on accountNameOf(theBox)
	tell application id "com.apple.mail"
		try
			set theName to name of account of theBox
		on error
			return ON_MY_MAC
		end try
	end tell
	if theName is missing value or theName is "" then return ON_MY_MAC
	return theName
end accountNameOf

-- A mailbox of theBoxes by its path, or by its own name where only one has
-- it; a name several share is refused with their paths.
on mailboxNamed(theBoxes, theName)
	set sameName to {}
	set samePaths to {}
	repeat with i from 1 to count of theBoxes
		set theBox to item i of theBoxes
		set thePath to my mailboxPath(theBox)
		if thePath is theName then return theBox
		tell application id "com.apple.mail" to set leafName to name of theBox
		if leafName is theName then
			set end of sameName to theBox
			set end of samePaths to thePath
		end if
	end repeat
	if (count of sameName) is 1 then return item 1 of sameName
	if (count of sameName) > 1 then error (my joined(samePaths, US)) number 9007
	error number 9002
end mailboxNamed

-- The account's own inbox, which Mail names in the person's language: the
-- one under Mail's inbox that is the account's, or else IMAP's INBOX.
on inboxOf(theAccount)
	tell application id "com.apple.mail"
		set accountId to id of theAccount
		try
			set theBoxes to every mailbox of inbox
			repeat with i from 1 to count of theBoxes
				if id of (account of (item i of theBoxes)) is accountId then return item i of theBoxes
			end repeat
		end try
	end tell
	tell application id "com.apple.mail" to set theBoxes to every mailbox of theAccount
	return my mailboxNamed(theBoxes, "INBOX")
end inboxOf

on searchedBoxes(accountName, boxName)
	if boxName is not "" then return {my mailboxNamed(my boxesOf(accountName), boxName)}
	if accountName is not "" then return my withoutCopies(my boxesOf(accountName))
	tell application id "com.apple.mail"
		set theAccounts to every account whose enabled is true
		set theBoxes to {}
		repeat with i from 1 to count of theAccounts
			set theBoxes to theBoxes & my withoutCopies(every mailbox of (item i of theAccounts))
		end repeat
		return theBoxes & (every mailbox)
	end tell
end searchedBoxes

-- An account's mailboxes without the ones that only repeat others: Gmail's
-- All Mail has every message of its labels and the inbox, and archived ones
-- no other mailbox has, but not its drafts, trash or spam.
on withoutCopies(theBoxes)
	set wholeMail to {"[Gmail]/All Mail", "[Google Mail]/All Mail"}
	set apart to {"All Mail", "Drafts", "Trash", "Bin", "Spam"}
	set kept to {}
	set isGmail to false
	repeat with i from 1 to count of theBoxes
		set theBox to item i of theBoxes
		tell application id "com.apple.mail" to set leafName to my str(name of theBox)
		if apart contains leafName or leafName starts with "[" then
			set thePath to my mailboxPath(theBox)
			if wholeMail contains thePath then set isGmail to true
			if thePath starts with "[G" and apart contains (text ((offset of "/" in thePath) + 1) thru -1 of thePath) then set end of kept to theBox
		end if
	end repeat
	if isGmail then return kept
	return theBoxes
end withoutCopies

-- A mailbox as the agent names it: its account, then its path.
on boxPath(theBox)
	return my accountNameOf(theBox) & " › " & my mailboxPath(theBox)
end boxPath

on person(theName, theAddress)
	if theName is missing value or theName is "" then return my str(theAddress)
	return theName & " <" & my str(theAddress) & ">"
end person

-- The mailbox placeOf last answered for, and its answer: a run of messages
-- is mostly from one, and working it out takes Mail several events.
property lastBox : missing value
property lastPlace : ""

-- A mailbox's account and its path, as a message's line has them.
on placeOf(theBox)
	if theBox is not my lastBox then
		set my lastPlace to my accountNameOf(theBox) & US & my mailboxPath(theBox)
		set my lastBox to theBox
	end if
	return my lastPlace
end placeOf

-- A message without its Message-ID, which Mail may have to download.
on summaryLine(theMessage)
	tell application id "com.apple.mail"
		return ((id of theMessage) as text) & US & my placeOf(mailbox of theMessage) & US & my iso(date received of theMessage) & US & my str(sender of theMessage) & US & my str(subject of theMessage) & US & ((read status of theMessage) as text) & US & ((flagged status of theMessage) as text)
	end tell
end summaryLine

on messageLine(theMessage)
	tell application id "com.apple.mail" to set theMessageId to my str(message id of theMessage)
	return my summaryLine(theMessage) & US & theMessageId
end messageLine

-- A message by Mail's own number for it, which is unique across all of its
-- mailboxes: asked of any one of them, the inbox included, Mail finds the
-- message wherever it is. The reference goes straight to it. A whose filter
-- has Mail look at every message in the mailbox, and one on message id has it
-- download each header it lacks, frozen until the last arrives. The class is
-- by its code because "message id" reads as the property.
on findMessage(theNumber)
	tell application id "com.apple.mail"
		try
			set theMessage to «class mssg» id (theNumber as integer) of inbox
			set found to id of theMessage
		on error errorText number errorNumber
			if errorNumber is -1728 then error number 9003
			error errorText number errorNumber
		end try
		return theMessage
	end tell
end findMessage

-- What the scripts read of a whole mailbox, kept as properties since a list
-- in a variable is copied each time an item is taken from it.
--
-- Mail reads the whole mailbox from its database for every event that names
-- its messages, for each message of a range (messages 1 thru 20), and does
-- nothing else until it has. So a mailbox is read one property of every
-- message at a time, which takes Mail about a second for each 15,000, and
-- the matching is done here: a whose filter takes it many times as long.
property theIds : {}
property theSubjects : {}
property theSenders : {}
property theReads : {}
property theDates : {}
`;

/** Mail's scripts, by what each does. */
export const MAIL_SCRIPTS = {
  accounts: `${SCRIPT_HELPERS}
on run argv
	set out to {}
	tell application id "com.apple.mail"
		set theAccounts to every account
		repeat with i from 1 to count of theAccounts
			set theAccount to item i of theAccounts
			set end of out to (name of theAccount) & US & my joined(email addresses of theAccount, ",") & US & ((enabled of theAccount) as text)
		end repeat
	end tell
	return my joined(out, RS)
end run
`,
  compose: `${SCRIPT_HELPERS}
on run argv
	set sendNow to (item 1 of argv) is "send"
	set theSubject to item 2 of argv
	set theBody to item 3 of argv
	set theSender to item 4 of argv
	set senderAddress to item 5 of argv
	set {toList, i} to my takeList(argv, 6)
	set {ccList, i} to my takeList(argv, i)
	set {bccList, i} to my takeList(argv, i)
	set {pathList, i} to my takeList(argv, i)
	set fileList to {}
	repeat with thePath in pathList
		set end of fileList to POSIX file (contents of thePath)
	end repeat
	tell application id "com.apple.mail"
		if (count of (every account whose enabled is true)) is 0 then error number 9004
		-- Mail sends from its default account, without a word, when no
		-- account has the sender's address.
		if theSender is not "" then
			set known to false
			repeat with theAccount in (every account)
				if (email addresses of theAccount) contains senderAddress then set known to true
			end repeat
			if not known then error number 9006
		end if
		set theMessage to make new outgoing message with properties {subject:theSubject, content:theBody, visible:(not sendNow)}
		if theSender is not "" then set sender of theMessage to theSender
		tell theMessage
			repeat with theAddress in toList
				make new to recipient at end of to recipients with properties {address:(contents of theAddress)}
			end repeat
			repeat with theAddress in ccList
				make new cc recipient at end of cc recipients with properties {address:(contents of theAddress)}
			end repeat
			repeat with theAddress in bccList
				make new bcc recipient at end of bcc recipients with properties {address:(contents of theAddress)}
			end repeat
			repeat with theFile in fileList
				tell content to make new attachment with properties {file name:(contents of theFile)} at after last paragraph
			end repeat
		end tell
		if sendNow then
			if (count of fileList) > 0 then delay 1
			send theMessage
		end if
	end tell
	return ""
end run
`,
  flag: `${MAIL_HELPERS}
on run argv
	set theMessage to my findMessage(item 1 of argv)
	set theIndex to (item 3 of argv) as integer
	tell application id "com.apple.mail"
		if (item 2 of argv) is "true" then
			set flagged status of theMessage to true
			if theIndex is not -1 then set flag index of theMessage to theIndex
		else
			set flagged status of theMessage to false
		end if
	end tell
	return my messageLine(theMessage)
end run
`,
  list: `${MAIL_HELPERS}
on run argv
	set accountName to item 1 of argv
	set boxName to item 2 of argv
	set unreadOnly to (item 3 of argv) is "1"
	set theLimit to (item 4 of argv) as integer
	tell application id "com.apple.mail"
		if boxName is not "" then
			set theBox to my mailboxNamed(my boxesOf(accountName), boxName)
		else if accountName is ON_MY_MAC then
			error number 9002
		else if accountName is not "" then
			set theBox to my inboxOf(my accountNamed(accountName))
		else
			set theBox to inbox
		end if
		set my theIds to id of messages of theBox
		delay 0.1
		set my theDates to date received of messages of theBox
		if unreadOnly then
			delay 0.1
			set my theReads to read status of messages of theBox
		end if
	end tell
	set total to count of my theIds
	if (count of my theDates) is not total or (unreadOnly and (count of my theReads) is not total) then error number 9008
	set out to {}
	repeat with k in my newestPlaces(theLimit, unreadOnly)
		set end of out to my summaryLine(my findMessage(item k of my theIds))
	end repeat
	return my joined(out, RS)
end run

-- The places of the newest messages, newest first. Mail gives a mailbox
-- newest first, but its inbox one account after another, so the list is
-- read as runs that are each in order, and the newest of their heads taken.
on newestPlaces(theLimit, unreadOnly)
	set total to count of my theDates
	if total is 0 then return {}
	set heads to {1}
	set ends to {}
	repeat with k from 2 to total
		if item k of my theDates > item (k - 1) of my theDates then
			set end of ends to k - 1
			set end of heads to k
		end if
	end repeat
	set end of ends to total
	set places to {}
	repeat while (count of places) < theLimit
		set best to 0
		repeat with r from 1 to count of heads
			set k to item r of heads
			if unreadOnly then
				repeat while k is not greater than (item r of ends) and item k of my theReads
					set k to k + 1
				end repeat
				set item r of heads to k
			end if
			if k is not greater than (item r of ends) then
				if best is 0 then
					set best to r
				else if item k of my theDates > item (item best of heads) of my theDates then
					set best to r
				end if
			end if
		end repeat
		if best is 0 then exit repeat
		set end of places to item best of heads
		set item best of heads to (item best of heads) + 1
	end repeat
	return places
end newestPlaces
`,
  mailboxes: `${MAIL_HELPERS}
on run argv
	set accountName to item 1 of argv
	set out to {}
	tell application id "com.apple.mail"
		if accountName is ON_MY_MAC then
			set theAccounts to {}
		else if accountName is not "" then
			set theAccounts to {my accountNamed(accountName)}
		else
			set theAccounts to every account whose enabled is true
		end if
		repeat with i from 1 to count of theAccounts
			set theAccount to item i of theAccounts
			set theName to name of theAccount
			set theBoxes to every mailbox of theAccount
			set theCounts to unread count of every mailbox of theAccount
			repeat with k from 1 to count of theBoxes
				set end of out to theName & US & my mailboxPath(item k of theBoxes) & US & ((item k of theCounts) as text)
			end repeat
		end repeat
		if accountName is "" or accountName is ON_MY_MAC then
			set theBoxes to every mailbox
			set theCounts to unread count of every mailbox
			repeat with k from 1 to count of theBoxes
				set end of out to ON_MY_MAC & US & my mailboxPath(item k of theBoxes) & US & ((item k of theCounts) as text)
			end repeat
		end if
	end tell
	return my joined(out, RS)
end run
`,
  markRead: `${MAIL_HELPERS}
on run argv
	set theMessage to my findMessage(item 1 of argv)
	tell application id "com.apple.mail"
		set read status of theMessage to ((item 2 of argv) is "true")
	end tell
	return my messageLine(theMessage)
end run
`,
  // Mail may download each one from the server and does nothing else until it
  // arrives, so each is an event of its own, and a slow one or many that add
  // up end the run.
  messageIds: `${MAIL_HELPERS}
on run argv
	set out to {}
	set answering to true
	set startedAt to current date
	repeat with i from 1 to count of argv
		set theMessageId to ""
		if (current date) - startedAt > 10 then set answering to false
		if answering then
			try
				with timeout of 5 seconds
					tell application id "com.apple.mail" to set theMessageId to my str(message id of (my findMessage(item i of argv)))
				end timeout
			on error number errorNumber
				if errorNumber is -1712 then set answering to false
			end try
		end if
		set end of out to theMessageId
	end repeat
	return my joined(out, US)
end run
`,
  move: `${MAIL_HELPERS}
on run argv
	set theMessage to my findMessage(item 1 of argv)
	tell application id "com.apple.mail"
		set accountName to my accountNameOf(mailbox of theMessage)
		try
			set theBox to my mailboxNamed(my boxesOf(accountName), item 2 of argv)
		on error errorText number errorNumber
			if errorNumber is 9002 then error number 9005
			error errorText number errorNumber
		end try
		move theMessage to theBox
		return accountName & US & my mailboxPath(theBox)
	end tell
end run
`,
  read: `${MAIL_HELPERS}
on run argv
	set theMessage to my findMessage(item 1 of argv)
	tell application id "com.apple.mail"
		set toList to {}
		repeat with theRecipient in (to recipients of theMessage)
			set end of toList to my person(name of theRecipient, address of theRecipient)
		end repeat
		set ccList to {}
		repeat with theRecipient in (cc recipients of theMessage)
			set end of ccList to my person(name of theRecipient, address of theRecipient)
		end repeat
		set attachmentNames to name of every mail attachment of theMessage
		set theText to my str(content of theMessage)
	end tell
	return my messageLine(theMessage) & US & my joined(toList, ", ") & US & my joined(ccList, ", ") & US & my joined(attachmentNames, GS) & US & theText
end run
`,
  reply: `${MAIL_HELPERS}
on run argv
	set theMessage to my findMessage(item 1 of argv)
	set sendNow to (item 2 of argv) is "send"
	set replyAll to (item 3 of argv) is "all"
	set theBody to item 4 of argv
	tell application id "com.apple.mail"
		-- A reply made with its window open, from a process in the
		-- background, drops the content set afterward, so the window opens
		-- only once the reply is filled in.
		set theReply to reply theMessage opening window false reply to all replyAll
		set quoted to my str(content of theReply)
		if quoted is "" then
			set content of theReply to theBody
		else
			set content of theReply to theBody & return & return & quoted
		end if
		set toList to address of every to recipient of theReply
		set theSubject to my str(subject of theReply)
		if sendNow then
			send theReply
		else
			set visible of theReply to true
		end if
	end tell
	return theSubject & US & my joined(toList, ",")
end run
`,
  // Mail answers the person between two events, and one it takes too long
  // over ends the search: it goes on with that event whether or not anyone
  // waits, so another would only wait behind it.
  search: `${MAIL_HELPERS}
property SECONDS_TO_START_IN : 75

on run argv
	set theQuery to item 1 of argv
	set theLimit to (item 4 of argv) as integer
	set startedAt to current date
	set theBoxes to my searchedBoxes(item 2 of argv, item 3 of argv)
	set found to {}
	set failed to {}
	set stopped to false
	repeat with i from 1 to count of theBoxes
		if (current date) - startedAt > SECONDS_TO_START_IN then set stopped to true
		if stopped then
			set end of failed to my boxPath(item i of theBoxes)
		else
			try
				set found to found & my matchesIn(item i of theBoxes, theQuery, theLimit)
			on error number errorNumber
				if errorNumber is -1712 then set stopped to true
				if errorNumber is not -1728 then set end of failed to my boxPath(item i of theBoxes)
			end try
		end if
	end repeat
	set out to {}
	set taken to {}
	repeat with theMatch in my newestFirst(found)
		if (count of out) is theLimit then exit repeat
		set theNumber to text ((offset of US in theMatch) + 1) thru -1 of theMatch
		if taken does not contain theNumber then
			set end of taken to theNumber
			set end of out to my summaryLine(my findMessage(theNumber))
		end if
	end repeat
	return my recordsAndFailed(out, failed)
end run

-- Matches, each its date and then its number, sorted by the date.
on newestFirst(matches)
	set sorted to {}
	repeat with theMatch in matches
		set theMatch to contents of theMatch
		set k to count of sorted
		repeat while k > 0 and (item k of sorted) < theMatch
			set k to k - 1
		end repeat
		if k is 0 then
			set beginning of sorted to theMatch
		else if k is (count of sorted) then
			set end of sorted to theMatch
		else
			set sorted to (items 1 thru k of sorted) & {theMatch} & (items (k + 1) thru -1 of sorted)
		end if
	end repeat
	return sorted
end newestFirst

-- The newest messages of a mailbox whose subject or sender has the words.
-- Mail lists a mailbox's messages newest first. One that arrives between the
-- reads puts them out of step, so the mailbox is read again.
on matchesIn(theBox, theQuery, theLimit)
	repeat 3 times
		with timeout of 30 seconds
			tell application id "com.apple.mail"
				set my theSubjects to subject of messages of theBox
				delay 0.1
				set my theSenders to sender of messages of theBox
			end tell
		end timeout
		if (count of my theSubjects) is (count of my theSenders) then
			set places to {}
			repeat with k from 1 to count of my theSubjects
				if (item k of my theSubjects) contains theQuery or (item k of my theSenders) contains theQuery then
					set end of places to k
					if (count of places) is theLimit then exit repeat
				end if
			end repeat
			if (count of places) is 0 then return {}
			set found to my messagesAt(places, theBox)
			if found is not missing value then return found
		end if
	end repeat
	error number 9008
end matchesIn

-- The messages at these places of theSubjects, or missing value where the
-- mailbox has moved on since they were read.
on messagesAt(places, theBox)
	with timeout of 30 seconds
		tell application id "com.apple.mail"
			delay 0.1
			set my theIds to id of messages of theBox
			if (count of my theIds) is not (count of my theSubjects) then return missing value
			set out to {}
			repeat with k in places
				set theMessage to my findMessage(item k of my theIds)
				if subject of theMessage is not (item k of my theSubjects) then return missing value
				set end of out to my iso(date received of theMessage) & US & (item k of my theIds)
			end repeat
		end tell
	end timeout
	return out
end messagesAt
`,
} as const;

/** Finding an account and a folder, and naming a folder by its path. */
const NOTES_HELPERS = `${SCRIPT_HELPERS}
on accountNamed(theName)
	tell application id "com.apple.Notes"
		if theName is "" then return default account
		set theAccounts to every account
		repeat with i from 1 to count of theAccounts
			if name of (item i of theAccounts) is theName then return item i of theAccounts
		end repeat
	end tell
	error number 9011
end accountNamed

on folderPath(theFolder)
	tell application id "com.apple.Notes"
		set thePath to name of theFolder
		set theContainer to container of theFolder
		repeat while class of theContainer is folder
			set thePath to (name of theContainer) & "/" & thePath
			set theContainer to container of theContainer
		end repeat
	end tell
	return thePath
end folderPath

on allFolders(theAccount)
	set seen to {}
	set out to {}
	tell application id "com.apple.Notes"
		set queue to every folder of theAccount
		repeat while (count of queue) > 0
			set theFolder to item 1 of queue
			set queue to rest of queue
			set theId to id of theFolder
			if seen does not contain theId then
				set end of seen to theId
				set end of out to theFolder
				set queue to queue & (every folder of theFolder)
			end if
		end repeat
	end tell
	return out
end allFolders

on folderAt(theAccount, thePath)
	set theFolders to my allFolders(theAccount)
	repeat with i from 1 to count of theFolders
		if my folderPath(item i of theFolders) is thePath then return item i of theFolders
	end repeat
	error number 9012
end folderAt

on searchedFolders(accountName, thePath)
	tell application id "com.apple.Notes"
		if thePath is not "" then return {my folderAt(my accountNamed(accountName), thePath)}
		if accountName is not "" then
			set theAccounts to {my accountNamed(accountName)}
		else
			set theAccounts to every account
		end if
	end tell
	-- Recently Deleted only where it is named: its notes are not live ones.
	set theFolders to {}
	repeat with i from 1 to count of theAccounts
		set accountFolders to my allFolders(item i of theAccounts)
		repeat with k from 1 to count of accountFolders
			if not my isTrash(item k of accountFolders) then set end of theFolders to item k of accountFolders
		end repeat
	end repeat
	return theFolders
end searchedFolders

on noteLine(theNote, thePath, accountName)
	tell application id "com.apple.Notes"
		return (id of theNote) & US & (name of theNote) & US & thePath & US & accountName & US & my iso(modification date of theNote) & US & ((password protected of theNote) as text)
	end tell
end noteLine

on accountOf(theFolder)
	tell application id "com.apple.Notes"
		set theContainer to container of theFolder
		repeat while class of theContainer is folder
			set theContainer to container of theContainer
		end repeat
		return name of theContainer
	end tell
end accountOf

on noteWithId(theId)
	tell application id "com.apple.Notes"
		try
			set theNote to note id theId
			set theName to name of theNote
		on error errorText number errorNumber
			if errorNumber is -1728 or errorNumber is -1719 or errorNumber is -1700 then error number 9013
			error errorText number errorNumber
		end try
		if password protected of theNote then error number 9014
		return theNote
	end tell
end noteWithId

-- Whether the folder is the account's Recently Deleted, which Notes names in
-- the person's language and marks in no way its scripting shows.
on isTrash(theFolder)
	tell application id "com.apple.Notes"
		if class of (container of theFolder) is folder then return false
		set theName to name of theFolder
	end tell
	set trashNames to {"Recently Deleted"}
	try
		set end of trashNames to localized string "Recently Deleted" in bundle (POSIX file "/System/Library/PrivateFrameworks/NotesShared.framework")
	end try
	return trashNames contains theName
end isTrash
`;

/** Notes' scripts, by what each does. */
export const NOTES_SCRIPTS = {
  append: `${NOTES_HELPERS}
on run argv
	set theNote to my noteWithId(item 1 of argv)
	tell application id "com.apple.Notes"
		if (count of attachments of theNote) > 0 then error number 9015
		set theBody to body of theNote
		-- Notes' scripting gives a checklist as a plain list, the same as a
		-- bulleted one, and writing that back makes it bullets.
		if theBody contains "<ul" then error number 9019
		set body of theNote to theBody & (item 2 of argv)
		return (id of theNote) & US & (name of theNote)
	end tell
end run
`,
  create: `${NOTES_HELPERS}
on run argv
	set theAccount to my accountNamed(item 1 of argv)
	tell application id "com.apple.Notes"
		if (item 2 of argv) is "" then
			set theFolder to default folder of theAccount
		else
			set theFolder to my folderAt(theAccount, item 2 of argv)
		end if
		set theNote to make new note at theFolder with properties {body:(item 3 of argv)}
		return (id of theNote) & US & (name of theNote) & US & my folderPath(theFolder) & US & (name of theAccount)
	end tell
end run
`,
  delete: `${NOTES_HELPERS}
on run argv
	set theId to item 1 of argv
	set theNote to my noteWithId(theId)
	tell application id "com.apple.Notes"
		set theFolder to container of theNote
		set theName to name of theNote
	end tell
	-- Deleting a note in Recently Deleted removes it for good.
	if my isTrash(theFolder) then error number 9016
	set thePath to my folderPath(theFolder)
	set accountName to my accountOf(theFolder)
	tell application id "com.apple.Notes"
		set folderId to id of theFolder
		delete theNote
		try
			set nowIn to container of note id theId
			set nowInId to id of nowIn
			set nowInName to name of nowIn
		on error
			set nowInId to ""
			set nowInName to ""
		end try
	end tell
	if nowInId is folderId then error number 9017
	return theName & US & thePath & US & accountName & US & nowInName
end run
`,
  folders: `${NOTES_HELPERS}
on run argv
	tell application id "com.apple.Notes"
		if (item 1 of argv) is not "" then
			set theAccounts to {my accountNamed(item 1 of argv)}
		else
			set theAccounts to every account
		end if
	end tell
	set out to {}
	repeat with i from 1 to count of theAccounts
		set theAccount to item i of theAccounts
		tell application id "com.apple.Notes" to set accountName to name of theAccount
		set theFolders to my allFolders(theAccount)
		repeat with k from 1 to count of theFolders
			set theFolder to item k of theFolders
			tell application id "com.apple.Notes" to set noteCount to count of notes of theFolder
			set end of out to accountName & US & my folderPath(theFolder) & US & (noteCount as text)
		end repeat
	end repeat
	return my joined(out, RS)
end run
`,
  list: `${NOTES_HELPERS}
on run argv
	set theFolders to my searchedFolders(item 1 of argv, item 2 of argv)
	set out to {}
	repeat with i from 1 to count of theFolders
		set theFolder to item i of theFolders
		set thePath to my folderPath(theFolder)
		set accountName to my accountOf(theFolder)
		tell application id "com.apple.Notes"
			set theIds to id of every note of theFolder
			set theNames to name of every note of theFolder
			set theDates to modification date of every note of theFolder
			set theLocks to password protected of every note of theFolder
		end tell
		repeat with k from 1 to count of theIds
			set end of out to (item k of theIds) & US & (item k of theNames) & US & thePath & US & accountName & US & my iso(item k of theDates) & US & ((item k of theLocks) as text)
		end repeat
	end repeat
	return my joined(out, RS)
end run
`,
  move: `${NOTES_HELPERS}
on run argv
	set theNote to my noteWithId(item 1 of argv)
	tell application id "com.apple.Notes"
		set fromFolder to container of theNote
	end tell
	if (item 2 of argv) is "" then
		set theAccount to my accountNamed(my accountOf(fromFolder))
	else
		set theAccount to my accountNamed(item 2 of argv)
	end if
	set theFolder to my folderAt(theAccount, item 3 of argv)
	if my isTrash(theFolder) then error number 9018
	tell application id "com.apple.Notes"
		set theName to name of theNote
		move theNote to theFolder
		-- A note moved to another account is a new note there, under a new id.
		try
			set theId to id of theNote
		on error
			set theId to ""
		end try
		set accountName to name of theAccount
	end tell
	return theId & US & theName & US & my folderPath(theFolder) & US & accountName
end run
`,
  read: `${NOTES_HELPERS}
on run argv
	set theNote to my noteWithId(item 1 of argv)
	tell application id "com.apple.Notes"
		set theFolder to container of theNote
		set theText to my str(plaintext of theNote)
		set theLine to my noteLine(theNote, my folderPath(theFolder), my accountOf(theFolder))
	end tell
	return theLine & US & theText
end run
`,
  // Notes takes a whole folder's names or texts in one event quickly, but a
  // whose filter's time grows with how many notes it finds, so the matching
  // is done here. The lists are properties since a list in a variable is
  // copied each time an item is taken from it.
  search: `${NOTES_HELPERS}
property theIds : {}
property theNames : {}
property theTexts : {}
property theDates : {}
property theLocks : {}

on run argv
	set theQuery to item 1 of argv
	set theFolders to my searchedFolders(item 2 of argv, item 3 of argv)
	set out to {}
	set failed to {}
	repeat with i from 1 to count of theFolders
		set theFolder to item i of theFolders
		set thePath to my folderPath(theFolder)
		set accountName to my accountOf(theFolder)
		try
			set out to out & my matchesIn(theFolder, theQuery, thePath, accountName)
		on error number errorNumber
			if errorNumber is not -1728 then set end of failed to accountName & " › " & thePath
		end try
	end repeat
	return my recordsAndFailed(out, failed)
end run

-- The lines of a folder's notes whose name or text has the words. A note
-- added or removed between the reads puts them out of step, so the folder is
-- read again.
on matchesIn(theFolder, theQuery, thePath, accountName)
	repeat 3 times
		tell application id "com.apple.Notes"
			set my theIds to id of every note of theFolder
			set my theNames to name of every note of theFolder
			try
				set my theTexts to plaintext of every note of theFolder
			on error errorText number errorNumber
				if errorNumber is -1712 then error errorText number errorNumber
				set my theTexts to my textsOneByOne()
			end try
			set my theDates to modification date of every note of theFolder
			set my theLocks to password protected of every note of theFolder
			set idsAfter to id of every note of theFolder
		end tell
		if idsAfter is my theIds and (count of my theTexts) is (count of my theIds) then
			set out to {}
			repeat with k from 1 to count of my theIds
				if (item k of my theNames) contains theQuery or my str(item k of my theTexts) contains theQuery then
					set end of out to (item k of my theIds) & US & (item k of my theNames) & US & thePath & US & accountName & US & my iso(item k of my theDates) & US & ((item k of my theLocks) as text)
				end if
			end repeat
			return out
		end if
	end repeat
	error number 9020
end matchesIn

-- The text of each of theIds, for a folder with a note whose text can't be
-- read, which is left empty so it still matches by name.
on textsOneByOne()
	set out to {}
	repeat with k from 1 to count of my theIds
		set theText to ""
		try
			tell application id "com.apple.Notes" to set theText to my str(plaintext of note id (item k of my theIds))
		end try
		set end of out to theText
	end repeat
	return out
end textsOneByOne
`,
} as const;

/** Messages' script. */
export const MESSAGES_SCRIPTS = {
  send: `${SCRIPT_HELPERS}
on run argv
	set theHandle to item 1 of argv
	set useSms to (item 2 of argv) is "sms"
	set theText to item 3 of argv
	tell application id "com.apple.MobileSMS"
		try
			if useSms then
				set theAccount to first account whose service type is SMS
			else
				set theAccount to first account whose service type is iMessage
			end if
		on error errorText number errorNumber
			if errorNumber is -1728 or errorNumber is -1719 then error number 9021
			error errorText number errorNumber
		end try
		if not (enabled of theAccount) then error number 9021
		send theText to participant theHandle of theAccount
	end tell
	return ""
end run
`,
} as const;
