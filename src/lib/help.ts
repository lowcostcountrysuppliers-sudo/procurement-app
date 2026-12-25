// The help of every screen: "How does this page work?" in the bar at the top. "*" stands for the number of a document.
// When a screen changes, change its text here too.
export type Help = { title: string; steps: string[]; note?: string };
type Entry = Help & { path: string; buyer?: Help };

export const APPROVAL_STEPS = [
  "The employee clicks \"Send to\" and the name of the manager in the basket. This starts the approval.",
  "The manager approves the request, sends it back or rejects it.",
  "Only then does the app create the draft PO, and the buyer sends it without a second manager approval.",
];
export const APPROVAL_NOTE = "A PO is only approved again if the buyer raises the amount, or if your company asks for one more approver, for example a Director for large amounts.";

const HELP: Entry[] = [
  { path: "/dashboard", title: "Your dashboard", steps: ["Look first at \"Waiting for your approval\". Click a document to open it and decide.", "The other boxes show what is open. Click a box to see the list behind it.", "\"Recent activity\" shows what happened last."], note: "You only see what your role allows." },
  { path: "/approvals", title: "Approvals", steps: ["This list shows every document that waits for your decision.", "Click the number to open it and check it.", "Approve it, or say why not. The person who sent it gets an email."], note: "The coloured labels show the steps: green is approved, yellow is waiting now." },
  { path: "/account", title: "My account", steps: ["Type your current password.", "Choose a new one with at least 10 characters and save it."] },

  { path: "/suppliers", title: "Supplier Master", steps: ["Search for a supplier, or choose a status, country or category.", "Click a name to see and change the details.", "Add a supplier by hand, or import many at once from a file."], note: "Only suppliers with the status Active or Draft can be chosen on a PO. Employees see only the products of Active suppliers in the shop." },
  { path: "/suppliers/import", title: "Import suppliers", steps: ["Download the template and fill in one supplier per row.", "Save it as CSV and upload it.", "If a row has a problem, nothing is imported and you see which rows to correct."] },
  { path: "/suppliers/new", title: "New supplier", steps: ["Fill in the name. Everything else can be added later.", "Add the email address, so the app can send POs to the supplier.", "Payment terms and currency are filled in on new POs automatically."] },
  { path: "/suppliers/*", title: "A supplier", steps: ["Change the details and save.", "\"Mark as preferred\" puts the products of this supplier first in the catalog shop.", "\"Deactivate\" or \"Block\" stops new POs. The history stays."], note: "A supplier can only be deleted while nothing uses it." },

  { path: "/catalog", title: "Catalog items", steps: ["Upload the price list of a supplier. The app checks it before it is saved.", "Search, and compare the suppliers of the same item.", "Add items to your basket and create draft POs from it."], note: "A price from a signed contract is used before the price list." },
  { path: "/catalog/shop", title: "The shop", steps: ["Search, or use the filter.", "Tick \"Compare\" on two or more products to see them side by side.", "Choose how many and click Add. Then open the Basket."], note: "★ Preferred: your company prefers to buy this one. Contract: the price is agreed in a contract. Not found? Use \"Ask the buyer\"." },
  { path: "/catalog/shop/compare", title: "Compare products", steps: ["Type how many you need and click \"Show prices\".", "Look at the price, the smallest order and the delivery.", "Add the best one to your basket."], note: "\"Lowest\" is only shown when all products have the same unit." },
  { path: "/catalog/shop/*", title: "A product", steps: ["Check the price, the smallest order and the delivery.", "Choose how many you need and click Add.", "Open the Basket when you are ready."] },
  {
    path: "/catalog/basket", title: "From the basket to the order", steps: APPROVAL_STEPS, note: APPROVAL_NOTE,
    buyer: { title: "Your basket", steps: ["Check the quantities. The app warns about minimum orders and packs.", "Click \"Create draft PO\". Every supplier gets its own PO.", "Open the draft PO, add the delivery date and tax, and submit it."], note: "Employees send their basket to their manager first. Buyers order directly, and the approval starts when the PO is submitted." },
  },
  {
    path: "/catalog/requests", title: "My requests", steps: ["The blue bar shows where your request is: sent, approved, ordered, confirmed by the supplier.", "If it was sent back, read the comment and click \"Change and send again\".", "\"Order the same again\" puts the same products in your basket."], note: "You get an email when it is decided and when it is ordered." ,
    buyer: { title: "Requests from employees", steps: ["\"To order\" shows approved requests. Their draft POs are ready: open one, check it, submit it and send it.", "\"Questions to answer\" shows what employees did not find in the shop.", "\"Waiting for the manager\" needs nothing from you yet."], note: `The manager's approval of the request also counts for the PO. ${APPROVAL_NOTE}` },
  },
  { path: "/catalog/requests/*", title: "From the request to the order", steps: APPROVAL_STEPS, note: APPROVAL_NOTE },
  { path: "/catalog/ask", title: "Ask the buyer", steps: ["Describe what you need, and how many.", "The buyer looks for it at an approved supplier and answers you.", "Often the buyer adds it to the shop, and you order it there."], note: "A question is not an order. Nothing is bought yet." },
  { path: "/catalog/new", title: "New item", steps: ["Choose the supplier and fill in the part number, description, unit and price.", "Add your own ERP part number if you have one. It is printed on the PO.", "A web address of a picture makes the item easier to find in the shop."] },
  { path: "/catalog/upload", title: "Price lists", steps: ["Choose the supplier and the Excel or CSV file you got from them.", "The app finds the columns by itself. You check everything on the next page.", "Upload a new list whenever prices change. The old prices stay in the history."], note: "Only the last list of a supplier can be undone." },
  { path: "/catalog/upload/*", title: "Check the price list", steps: ["See if the app found the right columns. Change them if not.", "Look at the large price changes and at the rows with a problem.", "Compare a few prices with your file, then save."], note: "Nothing is saved before you click Save. Empty cells never delete anything." },
  { path: "/catalog/*", title: "An item", steps: ["See the price now, the history and other suppliers of the same item.", "Change the details below, for example the ERP part number or the picture.", "Tick \"Preferred\" to show it first in the shop."], note: "To change a price, enter a new price with a start date. Old prices stay as they were." },

  { path: "/purchase-orders", title: "Purchase orders", steps: ["Create a PO and fill in the lines, or start from the catalog.", "Submit it. Small orders are approved automatically, others go to the approvers.", "After the approval, send it to the supplier by email. The supplier confirms it with one click."], note: "Choose a status in the list to see, for example, what waits for a confirmation." },
  { path: "/purchase-orders/new", title: "New purchase order", steps: ["Choose the supplier. Currency and payment terms are filled in for you.", "Add the lines, or click \"Add from catalog\".", "Save it as a draft. You can still change everything before you submit it."] },
  { path: "/purchase-orders/*/edit", title: "Edit the purchase order", steps: ["Change the details or the lines and save.", "Then submit it on the next page."], note: "For a PO from an employee's request: if you raise the amount, it needs a new approval." },
  { path: "/purchase-orders/*", title: "A purchase order", steps: ["The bar at the top shows where the PO is, and \"Next step\" says what to do.", "Submit, approve, send: the buttons show only what you can do now.", "When the goods arrive, enter the delivery dates and close the PO."], note: "To change a PO that was already sent, click \"Create revision\". The changed lines are marked for the supplier." },

  { path: "/contracts", title: "Contracts", steps: ["Create a contract from a template, or upload one that is already written.", "Agree on the text with the supplier, then send it for approval.", "After the approval it is signed and becomes active."], note: "The app reminds you before a contract ends or renews by itself." },
  { path: "/contracts/new", title: "New contract", steps: ["Is the contract already written? Upload the PDF or Word file.", "If not, choose a type and tick the clauses you need. The app writes the first draft.", "Fill in the supplier, the dates and the value, and save."] },
  { path: "/contracts/renewals", title: "Renewals", steps: ["See which contracts end or renew, and the last day to cancel.", "Click a contract to open its renewal alert.", "Decide: renew, renegotiate or let it end."], note: "\"At risk\" are contracts with a deadline soon and no decision yet." },
  { path: "/contracts/*/edit", title: "Edit the contract", steps: ["Change the details and save.", "The value and the dates are used for the reminders and the dashboard, so keep them right."] },
  { path: "/contracts/*/terms", title: "Contract variables", steps: ["Fill in the values, for example the notice period.", "The app puts them into the text of the contract.", "Click \"Save and finish\"."] },
  { path: "/contracts/*/clause", title: "Edit a clause", steps: ["Change the text and save. The app keeps the old version.", "This changes only this contract, not the clause library."] },
  { path: "/contracts/*/compare", title: "What changed", steps: ["Choose two versions.", "Green text is new, red text was removed."], note: "Only versions with text (Word or template) can be compared, not PDF files." },
  { path: "/contracts/*/renewal", title: "Renewal alert", steps: ["Read the summary and look at the last day to cancel.", "Choose your decision and save it.", "The reminders for this deadline then stop."] },
  { path: "/contracts/*", title: "A contract", steps: ["The bar at the top shows the stage: draft, negotiation, agreed, approval, signature, active.", "Share the text with the supplier or a colleague and collect their changes.", "When everybody agrees, send it for approval, then for signature."], note: "Prices entered under Items are used in the catalog and on POs once the contract is active." },

  { path: "/evaluations", title: "Vendor evaluation", steps: ["Start an evaluation and choose the suppliers and the period.", "Each department gives its own scores.", "When all scores are in, you see the total: green, amber or red."], note: "The supplier sees the result only when a buyer sends it." },
  { path: "/evaluations/new", title: "Start an evaluation", steps: ["Choose the period and the deadline.", "The app proposes the suppliers you ordered from. Tick the ones you want.", "The evaluators get an email with a link."] },
  { path: "/evaluations/actions", title: "Improvement actions", steps: ["These are the promises to improve after a low score.", "Open one, do it and mark it as done.", "The app reminds the responsible person before the deadline."] },
  { path: "/evaluations/audits", title: "Supplier audits", steps: ["Every supplier has a last and a next audit date.", "After an audit, enter its date and save.", "The next audit is then planned one year later. You can change or remove it."] },
  { path: "/evaluations/questionnaires", title: "Questionnaires", steps: ["Send a list of Yes/No questions to a supplier by email.", "The supplier answers with the link and needs no account.", "Open the answers here when they arrive."] },
  { path: "/evaluations/questionnaires/*", title: "Answers of the supplier", steps: ["The ring shows the total. The boxes on the left show each section.", "Click a section to read the questions and answers."] },
  { path: "/evaluations/*", title: "A supplier evaluation", steps: ["Give a score from 1 to 10 for each criterion that is yours, and submit.", "You see the scores of the others when everybody has submitted.", "For a low score, add an improvement action with a person and a date."], note: "Comments are internal. The supplier never sees them." },

  { path: "/spend", title: "Spend analysis", steps: ["See how much you spend, on what, and with whom.", "Use the filters at the top, for example the year or the category.", "Click a number, a bar or a country to see what is behind it."], note: "The figures come from the POs you sent and from files you uploaded, without VAT. Choose the currency at the top." },
  { path: "/spend/analysis", title: "Analysis", steps: ["Choose what you want to see, for example spend per category or per supplier.", "Use the filters to look at a part of it.", "Click a row to see the purchases behind it."] },
  { path: "/spend/items", title: "Items and prices", steps: ["See what you pay for each item, and to whom.", "Look for items with a price that went up, or with several suppliers.", "Click an item to see its purchases."] },
  { path: "/spend/opportunities", title: "Opportunities", steps: ["The app looks for possible savings in your own purchases.", "Open a card to see how the amount was calculated.", "Click \"Start project\" to work on it. It then appears under Savings."], note: "The amounts are estimates, not promises." },
  { path: "/spend/savings", title: "Savings", steps: ["Every saving goes from idea to in progress, agreed and done.", "Open one to change the prices or add a proof.", "The app counts what you really saved from your purchases."] },
  { path: "/spend/savings/new", title: "New saving", steps: ["Write down the old and the new price and the quantity per year.", "The app calculates the saving per year.", "Save it, and move it forward when something happens."] },
  { path: "/spend/savings/*", title: "A saving", steps: ["Change the numbers when you know more.", "Move it to the next step at the top.", "Add a proof, for example the new price list."] },
  { path: "/spend/kpis", title: "KPIs", steps: ["See the results per person: savings, spend under contract, deliveries on time and supplier scores.", "Compare them with the yearly target.", "Export the page to Excel if you need it for a meeting."], note: "Buyers see their own results. Managers, Finance and the company admin see everybody." },
  { path: "/spend/sort", title: "Purchases to sort", steps: ["Choose a category for each name in the list.", "The app remembers your choice for the next purchases.", "Start at the top: these names sort the most purchases at once."] },
  { path: "/spend/suppliers", title: "Suppliers by spend", steps: ["The largest suppliers are at the top.", "Click a supplier to see its purchases."] },
  { path: "/spend/lines", title: "Purchases", steps: ["These are the single purchases behind a number.", "Use the filters to see fewer, or export them to Excel."] },
  { path: "/spend/upload", title: "Upload purchases", steps: ["Export your purchases from your ERP or accounts to Excel.", "Upload the file. One row is one purchase.", "Check everything on the next page before it is saved."], note: "You can remove an uploaded file with all its purchases." },
  { path: "/spend/upload/*", title: "Check your file", steps: ["See if the app found the right columns, dates and amounts.", "Leave out rows you do not want, for example your own group companies.", "Answer the questions about suppliers, then save."] },

  { path: "/expenses", title: "My expenses", steps: ["Add a photo or a PDF of your receipt. The app reads the shop, date and total.", "Check what is marked, then send your expenses for approval.", "You see here on which day you get your money."], note: "Several receipts on one page are fine. The app separates them." },
  { path: "/expenses/new", title: "Add an expense", steps: ["Type the shop, the date and the amount, or the distance for your own car.", "Choose the type and who paid.", "Save it. You send it together with your other expenses."], note: "An expense without a receipt needs a short explanation." },
  { path: "/expenses/claims", title: "All claims", steps: ["See every claim that was sent, and its status.", "Click one to see the receipts and the approvals.", "Finance exports the approved claims for the accounts here."] },
  { path: "/expenses/claims/*", title: "An expense claim", steps: ["The bar shows the stage: sent, approval, to be paid, paid.", "Approvers look at the receipts and the warnings, then decide below.", "If it was sent back, correct it and send it again."] },
  { path: "/expenses/pay", title: "To pay", steps: ["These claims are approved. The day shows when to pay.", "Pay them in your bank.", "Mark them as paid here. The employees get an email."] },
  { path: "/expenses/overview", title: "Expense overview", steps: ["See what your company spends, per type, person and month.", "Choose the year and the currency at the top.", "Click a box at the top to see the claims behind it."] },
  { path: "/expenses/settings", title: "Expense settings", steps: ["Set the limits per type, for example per hotel night.", "Choose when people get their money.", "Set the reminders and the rate for own cars."], note: "Only Finance sees and changes this page." },
  { path: "/expenses/trips/new", title: "Plan a trip", steps: ["Write down where, when and what it will cost.", "Ask for money in advance if you need it.", "Your trip may need an approval. The page tells you before you send it."] },
  { path: "/expenses/trips/*", title: "A trip", steps: ["Compare the plan with what the trip really cost.", "Add your receipts to this trip.", "Send them for approval when you are back."] },
  { path: "/expenses/*", title: "An expense", steps: ["Compare the fields with the receipt.", "Check the marked fields first: the app was not sure about them.", "Save it, and send it with your other expenses."] },

  { path: "/settings", title: "Settings", steps: ["Start with Company details, Users and Approval workflows.", "Then add your categories, payment terms and T&C.", "Everything can be changed later."], note: "Only company admins see this page." },
  { path: "/settings/users", title: "Users", steps: ["Add a colleague with a role, a department and the own manager.", "The colleague gets an email with the link and a temporary password.", "Untick Active when somebody leaves. The history stays."], note: "The own manager approves the catalog requests and the expenses of this person. Without one, the company admin decides about requests." },
  { path: "/settings/approvals", title: "Approval workflows", steps: ["Add a rule: from which amount, and who approves.", "If several rules match, all their steps are used, the lowest amount first.", "Type an amount in the test field to see who would approve."], note: "Catalog requests of employees always go to the own manager. The PO made from it is not approved by that manager again." },
  { path: "/settings/company", title: "Company details", steps: ["Fill in the address, tax number and logo. They are printed on every PO.", "Set up to which amount a PO needs no approval.", "Set the reminder before a delivery date."] },
  { path: "/settings/catalog", title: "Catalog settings", steps: ["Choose if small requests go to the buyer without the manager, and up to which amount.", "Choose which price changes count as large when a price list is checked."] },
  { path: "/settings/categories", title: "Categories", steps: ["Give each category a code and a name.", "Mark it as direct (goes into your products) or indirect (everything else).", "Switch off what you no longer need."] },
  { path: "/settings/codes", title: "GL accounts and cost centres", steps: ["Add the codes of your accounts, or upload them from Excel.", "Decide if they are required on every PO line."] },
  { path: "/settings/payment-terms", title: "Payment terms", steps: ["Add a code, a name and the number of days.", "Buyers can then choose it on suppliers and POs."] },
  { path: "/settings/tax-codes", title: "Tax codes", steps: ["Add the tax rates you use on PO lines and expenses.", "Switch off a code instead of deleting it."] },
  { path: "/settings/terms", title: "Terms and conditions", steps: ["Write your terms once and give them a name.", "Mark one as the default for all POs.", "A supplier can have its own terms."] },
  { path: "/settings/contract-types", title: "Contract types and templates", steps: ["Rename, add or switch off contract types.", "Choose the clauses of each template.", "New contracts then start with this text."] },
  { path: "/settings/clauses", title: "Clause library", steps: ["Write each clause once.", "Use it in as many templates as you like.", "A change goes into all templates, but not into contracts that already exist."] },
  { path: "/settings/evaluation", title: "Vendor evaluation settings", steps: ["Choose what suppliers are scored on, and how much each point counts.", "Choose who gives each score.", "Set the limits for green and red, and the reminders."] },
  { path: "/settings/questionnaires", title: "Questionnaires", steps: ["Write sections with Yes/No questions.", "Send them to suppliers under Vendor evaluation, Questionnaires."], note: "Questionnaires you already sent do not change." },
  { path: "/settings/spend", title: "Spend analysis settings", steps: ["Choose the currency of the totals.", "Choose the low cost countries and the size groups of suppliers."], note: "This changes only what Spend analysis shows." },

  { path: "/platform", title: "Your customers", steps: ["See every customer, the trial or contract dates and the users.", "Click a customer to change dates, seats and modules.", "Invite a new customer by email."] },
  { path: "/platform/invite", title: "Invite a customer", steps: ["Fill in the email address, the dates and the modules.", "The customer gets a link to sign up."] },
  { path: "/platform/*", title: "A customer", steps: ["Change the dates, the number of users and the modules.", "A module that is switched off is hidden. Its data stays."] },
];

const RULES = HELP.map((h) => ({ h, parts: h.path.split("/") }));
// The most exact path wins: a fixed word before a "*".
export function helpFor(path: string, buyer: boolean): Help | null {
  const parts = path.replace(/\/$/, "").split("/");
  const found = RULES.filter((r) => r.parts.length === parts.length && r.parts.every((p, i) => p === "*" || p === parts[i])).sort((a, b) => a.parts.filter((p) => p === "*").length - b.parts.filter((p) => p === "*").length)[0]?.h;
  return found ? (buyer && found.buyer) || found : null;
}
