use framework "Foundation"
use scripting additions

on run argv
  set {theTitle, theNotes, theWhen, theDeadline, theTags, theProject, theArea} to argv
  set theStart to missing value
  if theWhen is not "" and theWhen is not in {"today", "anytime", "someday"} then set theStart to my dateOf(theWhen, "when")
  set theDue to missing value
  if theDeadline is not "" then set theDue to my dateOf(theDeadline, "deadline")
  if theProject is not "" and theArea is not "" then error "Give a project or an area, not both." number 1000
  tell application "Things3"
    set hasProject to theProject is "" or (exists project theProject)
    set hasArea to theArea is "" or (exists area theArea)
  end tell
  if not hasProject then error "There is no project named " & quote & theProject & quote & "." number 1000
  if not hasArea then error "There is no area named " & quote & theArea & quote & "." number 1000
  tell application "Things3"
    set theToDo to make new to do with properties {name:theTitle}
    if theNotes is not "" then set notes of theToDo to theNotes
    if theTags is not "" then set tag names of theToDo to theTags
    if theDue is not missing value then set due date of theToDo to theDue
    if theProject is not "" then set project of theToDo to project theProject
    if theArea is not "" then set area of theToDo to area theArea
    if theWhen is "today" then
      move theToDo to list "Today"
    else if theWhen is "anytime" then
      move theToDo to list "Anytime"
    else if theWhen is "someday" then
      move theToDo to list "Someday"
    else if theStart is not missing value then
      schedule theToDo for theStart
    end if
  end tell
  set theAnswer to current application's NSMutableDictionary's new()
  theAnswer's setObject:(my todoRow(theToDo)) forKey:"added"
  return my printed(theAnswer)
end run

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
