// Companies in the USA pay sales tax, everybody else VAT (KDV, USt). Sales tax depends on the delivery address and cannot be claimed back.
export const usesSalesTax = (country: string) => country === "US";
export const taxName = (country: string) => (usesSalesTax(country) ? "Sales tax" : "VAT");
export const taxWord = (country: string) => (usesSalesTax(country) ? "sales tax" : "VAT"); // inside a sentence
export const taxIdName = (country: string) => (usesSalesTax(country) ? "Tax ID" : "VAT");
// 8.250 becomes "8.25%".
export const percent = (rate: unknown) => `${Number(rate).toLocaleString("en-GB", { maximumFractionDigits: 3 })}%`;
// How a saved delivery address is printed on an order.
export const shipToOf = (a: { name: string; address: string }) => `${a.name}\n${a.address}`;
