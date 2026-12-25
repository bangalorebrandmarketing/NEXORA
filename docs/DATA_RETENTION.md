# Data retention (proposal for BBM's legal review)

The spec requires retention and deletion rules "with legal review". NEXORA does not set retention periods on its own: the periods below are **blank until BBM's legal or tax adviser fills them in**. Until then nothing is deleted automatically.

| Data | Where | What NEXORA does now | Period (BBM to decide) | Basis to confirm |
|---|---|---|---|---|
| Leads that never became clients | `leads`, `lead_activities`, `call_logs` | Kept; can be archived | | DPDP Act purpose limitation; marketing consent |
| WhatsApp messages and media metadata | `whatsapp_*` | Kept; opt-outs honoured | | DPDP Act; Meta terms |
| Call recordings | Not stored (only call notes) | — | | Consent if ever added |
| Client documents, agreements, signed copies | private Storage, `documents`, `agreements` | Kept; approved versions immutable | | Contract law, limitation periods |
| Invoices, payments, credit notes, expenses | `invoices`, `payments`, … | Kept; issued records immutable | | GST and income-tax record-keeping rules |
| Timesheets and manpower costs | `timesheet_entries`, `payable_hours`, `manpower_costs` | Kept | | Labour/tax rules |
| Audit log | `audit_logs` | Append-only, kept | | Security and dispute needs |
| AI request log | `ai_requests` | Kept; prompts are not stored | | Internal policy |
| Backups | off-site copies | As kept by BBM | | Same as the longest of the above |

## Requests from people (access, correction, erasure)

Handle by email to BBM; find the person's records by phone/email in the lead inbox and clients. Correct through the normal screens (changes are audited). Erasure of records that the law requires BBM to keep (for example invoices) is refused with the reason; other records can be anonymised by an admin with a database change recorded in the incident log, until a built-in tool is added once the periods above are decided.
