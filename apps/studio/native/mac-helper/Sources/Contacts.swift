import Contacts
import Foundation

// Contacts through the Contacts framework: reading people, adding, changing
// and deleting them, and the groups they are in. Each person is named by
// CNContact.identifier, and a link opens their card in Contacts.

let contactKeys: [CNKeyDescriptor] = [
  CNContactGivenNameKey, CNContactFamilyNameKey, CNContactNicknameKey,
  CNContactOrganizationNameKey, CNContactJobTitleKey, CNContactEmailAddressesKey,
  CNContactPhoneNumbersKey, CNContactBirthdayKey, CNContactPostalAddressesKey,
].map { $0 as CNKeyDescriptor }

/// Characters a URL keeps as they are; the rest are percent-encoded.
let urlUnreserved = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))

/// The address that opens a card or a group in Contacts: its identifier,
/// whose `:ABPerson` or `:ABGroup` colon is encoded.
func contactsLink(_ identifier: String) -> String {
  "addressbook://" + (identifier.addingPercentEncoding(withAllowedCharacters: urlUnreserved)
    ?? identifier)
}

func birthdayText(_ birthday: DateComponents) -> String {
  birthday.year.map { String(format: "%04d-%02d-%02d", $0, birthday.month ?? 0, birthday.day ?? 0) }
    ?? String(format: "--%02d-%02d", birthday.month ?? 0, birthday.day ?? 0)
}

/// A birthday: 1990-04-12, or 04-12 without a year (the answers write
/// --04-12, which would read as an option).
func parseBirthday(_ text: String) -> DateComponents {
  var parts = text.split(separator: "-").map { Int($0) }
  if parts.count == 2 { parts.insert(nil, at: 0) }
  guard parts.count == 3, let month = parts[1], let day = parts[2], (1...12).contains(month),
    (1...31).contains(day), text.split(separator: "-").count == 2 || parts[0] != nil
  else { fail("\(text) is not a birthday this reads: 1990-04-12, or 04-12 without a year.") }
  return DateComponents(year: parts[0], month: month, day: day)
}

func contactName(_ contact: CNContact) -> String {
  let name = [contact.givenName, contact.familyName].filter { !$0.isEmpty }.joined(separator: " ")
  return name.isEmpty ? contact.organizationName : name
}

/// A linked person's single fields, each from the first of its cards that
/// has it: the framework takes each one from a single card even when that
/// card has it empty. Its lists already come from every card.
func withFieldsFromCards(_ contact: CNContact) -> CNContact {
  let fields: [ReferenceWritableKeyPath<CNMutableContact, String>] = [
    \.givenName, \.familyName, \.nickname, \.organizationName, \.jobTitle,
  ]
  guard let filled = contact.mutableCopy() as? CNMutableContact,
    fields.contains(where: { filled[keyPath: $0].isEmpty }) || filled.birthday == nil
  else { return contact }
  let cards = cardsOf([contact.identifier], keys: contactKeys)
    .compactMap { $0.mutableCopy() as? CNMutableContact }
  guard cards.count > 1 else { return contact }
  for field in fields where filled[keyPath: field].isEmpty {
    filled[keyPath: field] = cards.map { $0[keyPath: field] }.first { !$0.isEmpty } ?? ""
  }
  if filled.birthday == nil { filled.birthday = cards.compactMap(\.birthday).first }
  return filled
}

func contactAnswer(_ found: CNContact) -> [String: Any] {
  let contact = withFieldsFromCards(found)
  let addresses = CNPostalAddressFormatter()
  return [
    "addresses": labeled(contact.postalAddresses) {
      addresses.string(from: $0).split(separator: "\n").joined(separator: ", ")
    },
    "birthday": contact.birthday.map(birthdayText) ?? NSNull(),
    "emails": labeled(contact.emailAddresses) { String($0) },
    "id": contact.identifier,
    "jobTitle": contact.jobTitle.isEmpty ? NSNull() : contact.jobTitle,
    "link": contactsLink(contact.identifier),
    "name": contactName(contact),
    "nickname": contact.nickname.isEmpty ? NSNull() : contact.nickname,
    "organization": contact.organizationName.isEmpty ? NSNull() : contact.organizationName,
    "phones": labeled(contact.phoneNumbers) { $0.stringValue },
  ]
}

/// The contact an id names: one card by its own id (the id add-contact
/// answers, which a change then reaches alone), or a linked person by the
/// id a search answers, every card in it at once.
func contactWithId(_ id: String) -> CNContact {
  let cards = cardsOf([id], keys: contactKeys)
  if cards.count == 1 { return cards[0] }
  do { return try contactStore.unifiedContact(withIdentifier: id, keysToFetch: contactKeys) }
  catch { fail("No contact has the id \(id); search for it again.") }
}

/// The cards one person is made of: their own, or each card in another
/// account that Contacts linked into it, which is where a save has to go.
func cardsOf(
  _ ids: [String], keys: [CNKeyDescriptor] = [CNContactIdentifierKey as CNKeyDescriptor]
) -> [CNContact] {
  let request = CNContactFetchRequest(keysToFetch: keys)
  request.unifyResults = false
  request.predicate = CNContact.predicateForContacts(withIdentifiers: ids)
  var found: [CNContact] = []
  do { try contactStore.enumerateContacts(with: request) { contact, _ in found.append(contact) } }
  catch { fail("Could not read the contact: \(error.localizedDescription)") }
  return found
}

/// The account a card or a group is in, by the predicate that finds it.
func accountMatching(_ predicate: NSPredicate) -> CNContainer? {
  (try? contactStore.containers(matching: predicate))?.first
}

func accountOf(card: CNContact) -> CNContainer? {
  accountMatching(CNContainer.predicateForContainerOfContact(withIdentifier: card.identifier))
}

/// Whether a card holds every word of the search, a word written as a phone
/// number (5551234567, 555-123-4567) matching a phone by its digits alone.
func contactMatches(_ search: String?, _ texts: [String?], phones: [String]) -> Bool {
  guard let search, !search.isEmpty else { return true }
  let haystack = texts.compactMap { $0 }.joined(separator: " ").lowercased()
  let digitsOf = { (text: String) in text.filter(\.isASCII).filter(\.isNumber) }
  let phoneDigits = phones.map(digitsOf)
  return search.lowercased().split(separator: " ").allSatisfy { word in
    if haystack.contains(word) { return true }
    let digits = digitsOf(String(word))
    return digits.count >= 3 && word.allSatisfy { $0.isNumber || "+-().".contains($0) }
      && phoneDigits.contains { $0.contains(digits) }
  }
}

/// A list of ids, from `--<name> a,b`.
func idsGiven(_ name: String = "ids") -> [String] {
  let ids = (given[name] ?? "").split(separator: ",").map(String.init).filter { !$0.isEmpty }
  if ids.isEmpty { fail("--\(name) takes one id or more, separated by commas.") }
  return ids
}

/// Core Data's own store errors. Contacts saves through Core Data in this
/// process, so one of these comes from its database, with no description.
let coreDataStoreErrors = 134_000..<135_000

/// What Core Data throws, on macOS 26 and later, when a process without
/// Apple's notes entitlement changes a card that has a note (an empty one
/// included), or puts it in a group. Deleting the card still works.
let cardHasNoteError = 134_092

func execute(_ request: CNSaveRequest, _ what: String) {
  do { try contactStore.execute(request) } catch {
    let error = error as NSError
    if error.domain == NSCocoaErrorDomain, error.code == cardHasNoteError {
      fail(
        "Could not \(what): macOS lets only the Contacts app change a card that has a note. Ask the person to make the change in Contacts, or to delete the card's note there, then try again."
      )
    }
    if error.domain == NSCocoaErrorDomain, coreDataStoreErrors.contains(error.code) {
      fail("Could not \(what): Contacts couldn't save it (Core Data error \(error.code)).")
    }
    fail("Could not \(what): \(error.localizedDescription)")
  }
}

struct LabeledInput: Decodable {
  let label: String?
  let value: String
}

/// `--emails` or `--phones` as a JSON list of `{label, value}`.
func labeledInput(_ name: String) -> [LabeledInput]? {
  guard let raw = given[name] else { return nil }
  guard let values = try? JSONDecoder().decode([LabeledInput].self, from: Data(raw.utf8)) else {
    fail("--\(name) takes a JSON list of {label, value}.")
  }
  return values
}

/// The framework's labels for emails and phones, by their English names.
let contactLabels: [String: String] = [
  "home": CNLabelHome, "work": CNLabelWork, "school": CNLabelSchool, "other": CNLabelOther,
  "icloud": CNLabelEmailiCloud, "mobile": CNLabelPhoneNumberMobile,
  "cell": CNLabelPhoneNumberMobile, "iphone": CNLabelPhoneNumberiPhone,
  "main": CNLabelPhoneNumberMain, "home fax": CNLabelPhoneNumberHomeFax,
  "work fax": CNLabelPhoneNumberWorkFax, "other fax": CNLabelPhoneNumberOtherFax,
  "pager": CNLabelPhoneNumberPager, "apple watch": CNLabelPhoneNumberAppleWatch,
]

/// The framework's own label for a word, in English or as this Mac names it
/// (the answers give labels as this Mac names them), so Contacts shows it in
/// the person's language; any other word stays as written.
func contactLabel(_ label: String?) -> String? {
  guard let label, !label.isEmpty else { return nil }
  let word = label.lowercased()
  return contactLabels[word]
    ?? contactLabels.values.first {
      CNLabeledValue<NSString>.localizedString(forLabel: $0).lowercased() == word
    } ?? label
}

/// Sets each field given; an empty value clears it, and a list given
/// replaces the whole list.
func applyContactFields(_ contact: CNMutableContact) {
  if let value = given["given-name"] { contact.givenName = value }
  if let value = given["family-name"] { contact.familyName = value }
  if let value = given["nickname"] { contact.nickname = value }
  if let value = given["organization"] { contact.organizationName = value }
  if let value = given["job-title"] { contact.jobTitle = value }
  if let emails = labeledInput("emails") {
    contact.emailAddresses = emails.map {
      CNLabeledValue(label: contactLabel($0.label), value: $0.value as NSString)
    }
  }
  if let phones = labeledInput("phones") {
    contact.phoneNumbers = phones.map {
      CNLabeledValue(label: contactLabel($0.label), value: CNPhoneNumber(stringValue: $0.value))
    }
  }
  if let value = given["birthday"] { contact.birthday = value.isEmpty ? nil : parseBirthday(value) }
}

func addContactAnswer() -> [String: Any] {
  let contact = CNMutableContact()
  applyContactFields(contact)
  if contact.givenName.isEmpty && contact.familyName.isEmpty && contact.organizationName.isEmpty {
    fail("add-contact needs a name or an organization.")
  }
  let request = CNSaveRequest()
  let account = contactStore.defaultContainerIdentifier()
  request.add(contact, toContainerWithIdentifier: account)
  let accountName =
    accountMatching(CNContainer.predicateForContainers(withIdentifiers: [account]))?.name
    ?? "the default account"
  execute(request, "add the contact to \(accountName), the default account in Contacts")
  return contactAnswer(contactWithId(contact.identifier))
}

func updateContactAnswer() -> [String: Any] {
  guard let id = given["id"] else { fail("update-contact needs --id.") }
  guard let contact = contactWithId(id).mutableCopy() as? CNMutableContact else {
    fail("Could not change the contact.")
  }
  applyContactFields(contact)
  let request = CNSaveRequest()
  request.update(contact)
  execute(request, "change the contact")
  return contactAnswer(contactWithId(id))
}

func deleteContactAnswer() -> [String: Any] {
  guard let id = given["id"] else { fail("delete-contact needs --id.") }
  let found = contactWithId(id)
  // Deleting the linked card the framework answers deletes nothing and
  // throws nothing, so each card in it is deleted.
  let cards = cardsOf([id])
  let request = CNSaveRequest()
  for card in cards {
    guard let card = card.mutableCopy() as? CNMutableContact else {
      fail("Could not delete the contact.")
    }
    request.delete(card)
  }
  execute(request, "delete the contact")
  let left = cardsOf(cards.map(\.identifier))
  if !left.isEmpty {
    let accounts = Set(left.compactMap { accountOf(card: $0)?.name }).sorted()
      .joined(separator: ", ")
    fail(
      "Could not delete \(contactName(found)): \(left.count) of its \(cards.count) linked cards are still in Contacts\(accounts.isEmpty ? "" : ", in \(accounts)")."
    )
  }
  return ["deleted": contactName(found), "id": id]
}

func groupAnswer(_ group: CNGroup) -> [String: Any] {
  let members =
    (try? contactStore.unifiedContacts(
      matching: CNContact.predicateForContactsInGroup(withIdentifier: group.identifier),
      keysToFetch: [CNContactIdentifierKey as CNKeyDescriptor])) ?? []
  return [
    "count": members.count, "id": group.identifier, "link": contactsLink(group.identifier),
    "name": group.name,
  ]
}

func allGroups() -> [CNGroup] {
  do { return try contactStore.groups(matching: nil) } catch {
    fail("Could not read the groups: \(error.localizedDescription)")
  }
}

/// The group `--group` names, by its id or its name; a name two groups
/// share is refused with their ids.
func groupNamed(_ name: String) -> CNGroup? {
  let groups = allGroups()
  if let group = groups.first(where: { $0.identifier == name }) { return group }
  let named = groups.filter { $0.name.caseInsensitiveCompare(name) == .orderedSame }
  if named.count > 1 {
    let ids = named.map { group in
      "\(group.identifier) (\(accountOf(group: group)?.name ?? "unknown account"))"
    }
    fail("More than one group is named \(name); pass its id instead: \(ids.joined(separator: ", ")).")
  }
  return named.first
}

func accountOf(group: CNGroup) -> CNContainer? {
  accountMatching(CNContainer.predicateForContainerOfGroup(withIdentifier: group.identifier))
}

/// Adds or removes the people `--ids` names in the group `--group`; adding
/// makes the group, in the account their cards are in, when there is none
/// by that name. A group has only cards from its own account, so each
/// person's card in that account is the one that joins or leaves.
func groupMembersAnswer(adding: Bool) -> [String: Any] {
  guard let name = given["group"], !name.isEmpty else { fail("This needs --group <name>.") }
  let people = idsGiven().map { id in
    let cards = cardsOf([id])
    return (
      name: contactName(contactWithId(id)),
      cards: cards.map { (card: $0, account: accountOf(card: $0)) }
    )
  }
  var group = groupNamed(name)
  if group == nil {
    guard adding else {
      let names = allGroups().map(\.name).joined(separator: ", ")
      fail("There is no group named \(name). There are: \(names.isEmpty ? "none" : names).")
    }
    // The account every one of them has a card in, the default one first.
    var shared = Set(people[0].cards.compactMap { $0.account?.identifier })
    for person in people.dropFirst() {
      shared.formIntersection(person.cards.compactMap { $0.account?.identifier })
    }
    let defaultAccount = contactStore.defaultContainerIdentifier()
    guard let accountId = shared.contains(defaultAccount) ? defaultAccount : shared.sorted().first
    else {
      let accounts = people.map { person in
        "\(person.name) (\(person.cards.compactMap { $0.account?.name }.joined(separator: ", ")))"
      }
      fail(
        "A group has only cards from its own account, and these people have no account in common: \(accounts.joined(separator: "; ")). Make a group for each account."
      )
    }
    let accountName =
      accountMatching(CNContainer.predicateForContainers(withIdentifiers: [accountId]))?.name
      ?? "their account"
    let made = CNMutableGroup()
    made.name = name
    let request = CNSaveRequest()
    request.add(made, toContainerWithIdentifier: accountId)
    execute(request, "make the group \(name) in \(accountName)")
    group = made
  }
  guard let group else { fail("Could not find the group \(name).") }
  let account = accountOf(group: group)
  let request = CNSaveRequest()
  var outside: [String] = []
  for person in people {
    guard let card = person.cards.first(where: { $0.account?.identifier == account?.identifier })
    else {
      let accounts = person.cards.compactMap { $0.account?.name }.joined(separator: ", ")
      outside.append("\(person.name) (\(accounts))")
      continue
    }
    if adding {
      request.addMember(card.card, to: group)
    } else {
      request.removeMember(card.card, from: group)
    }
  }
  if !outside.isEmpty {
    let groupAccount = account?.name ?? "another account"
    fail(
      adding
        ? "\(name) is a group in \(groupAccount), and a group has only cards from its own account. These people have no card there: \(outside.joined(separator: "; "))."
        : "\(name) is a group in \(groupAccount), and these people have no card there, so they are not in it: \(outside.joined(separator: "; "))."
    )
  }
  execute(request, adding ? "add to the group \(name)" : "remove from the group \(name)")
  return groupAnswer(group)
}
