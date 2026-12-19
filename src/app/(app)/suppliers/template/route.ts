const HEADER = "Name,Trading name,ERP number,Category code,VAT number,Address,City,Postal code,Country,Currency,Payment terms,Incoterm,Incoterm place,Email,Phone,IBAN,SWIFT,Contact name,Contact email,Contact phone,Notes";
const EXAMPLE = "Example Castings Ltd,,V10023,100,GB123456789,1 High Street,Sheffield,S1 2AB,GB,GBP,NET30,FCA,Sheffield,orders@example.com,+44 114 000 0000,,,Jane Smith,jane@example.com,,Delete this example row";

export function GET() {
  return new Response("\uFEFF" + HEADER + "\r\n" + EXAMPLE + "\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="supplier-import-template.csv"' },
  });
}
