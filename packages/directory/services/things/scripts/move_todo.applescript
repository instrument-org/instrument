use framework "Foundation"
use scripting additions

on run argv
  set {theId, toList, toProject, toArea, theWhen} to argv
  if toList is "" and toProject is "" and toArea is "" and theWhen is "" then error "Say where it goes: to_list, to_project, to_area or when." number 1000
  set theList to ""
  repeat with theCandidate in {"Inbox", "Today", "Anytime", "Someday"}
    if (contents of theCandidate) is toList then set theList to contents of theCandidate
  end repeat
  if toList is not "" and theList is "" then error "to_list is Inbox, Today, Anytime or Someday. For a day ahead, give when." number 1000
  set theStart to missing value
  if theWhen is not "" then set theStart to my dateOf(theWhen, "when")
  tell application "Things3"
    set hasProject to toProject is "" or (exists project toProject)
    set hasArea to toArea is "" or (exists area toArea)
  end tell
  if not hasProject then error "There is no project named " & quote & toProject & quote & "." number 1000
  if not hasArea then error "There is no area named " & quote & toArea & quote & "." number 1000
  set theToDo to my oneOpen(theId)
  tell application "Things3"
    if toProject is not "" then set project of theToDo to project toProject
    if toArea is not "" then set area of theToDo to area toArea
    if theList is not "" then move theToDo to list theList
    if theStart is not missing value then schedule theToDo for theStart
  end tell
  set theAnswer to current application's NSMutableDictionary's new()
  theAnswer's setObject:(my todoRow(theToDo)) forKey:"moved"
  return my printed(theAnswer)
end run

on oneOpen(theId)
  tell application "Things3"
    if not (exists to do id theId) then error "No to-do has the id " & quote & theId & quote & ". today, inbox, search and projects give each to-do's id." number 1000
    set theToDo to to do id theId
    if status of theToDo is not open then error "That to-do is already completed or canceled." number 1000
    return theToDo
  end tell
end oneOpen

on todoRow(theToDo)
  tell application "Things3"
    set theId to id of theToDo
    set theName to name of theToDo
    set theNotes to notes of theToDo
    set theTags to tag names of theToDo
    set theDue to due date of theToDo
    set theStatus to ""
    if status of theToDo is completed then set theStatus to "completed"
    if status of theToDo is canceled then set theStatus to "canceled"
    set theProject to ""
    try
      set theProject to name of project of theToDo
    end try
    set theArea to ""
    try
      set theArea to name of area of theToDo
    end try
  end tell
  set theRow to current application's NSMutableDictionary's new()
  theRow's setObject:theId forKey:"id"
  theRow's setObject:theName forKey:"name"
  if theNotes is not missing value and theNotes is not "" then theRow's setObject:theNotes forKey:"notes"
  if theTags is not missing value and theTags is not "" then theRow's setObject:theTags forKey:"tags"
  if theDue is not missing value then theRow's setObject:(my dayOf(theDue)) forKey:"deadline"
  if theStatus is not "" then theRow's setObject:theStatus forKey:"status"
  if theProject is not "" then theRow's setObject:theProject forKey:"project"
  if theArea is not "" then theRow's setObject:theArea forKey:"area"
  return theRow
end todoRow

on dayOf(theDate)
  set theFormatter to current application's NSDateFormatter's new()
  theFormatter's setLocale:(current application's NSLocale's localeWithLocaleIdentifier:"en_US_POSIX")
  theFormatter's setDateFormat:"yyyy-MM-dd"
  return (theFormatter's stringFromDate:theDate) as text
end dayOf

on dateOf(theText, theValue)
  set theFormatter to current application's NSDateFormatter's new()
  theFormatter's setLocale:(current application's NSLocale's localeWithLocaleIdentifier:"en_US_POSIX")
  theFormatter's setDateFormat:"yyyy-MM-dd"
  set theParsed to theFormatter's dateFromString:theText
  if theParsed is missing value then error theValue & " takes a day as YYYY-MM-DD." number 1000
  return theParsed as date
end dateOf

on printed(theAnswer)
  set theData to current application's NSJSONSerialization's dataWithJSONObject:theAnswer options:0 |error|:(missing value)
  return (current application's NSString's alloc()'s initWithData:theData encoding:4) as text
end printed
