/* Receipt and expense-line types, shared by the app and the server (no browser code here). */
export const TYPES = ['Fuel', 'Police fine', 'Border & permits', 'Parking', 'Weighbridge', 'Loading & offloading', 'Repairs & parts', 'Tyres', 'Driver & allowances', 'Road toll', 'Other'] as const;
export type RType = (typeof TYPES)[number];
export interface RLine { id: string; type: RType; plate: string; amount: number; currency: string; litres: number; description: string; payee: string }
export interface Receipt {
  id: string; created: string; updated: string;
  source: 'photo' | 'pdf' | 'text';
  files: { key: string; type: string; name: string }[];
  text: string;
  kind: string; vendor: string; docNo: string; date: string; country: string; place: string; driver: string;
  lines: RLine[]; total: number; notes: string;
  ai: 'read' | 'manual' | 'failed'; aiMsg: string; confidence: string;
  /** Approved: it counts. Set by the app when nothing is flagged (lib/moneyCheck.ts), else by a person. */
  checked: boolean;
  /** Why it waits for Finance or ops (or waited, once approved). */
  flags?: string[];
  /** 'auto', or the name of the person who approved it. */
  approvedBy?: string;
  /** sha256 of the file it was read from (a PDF from WhatsApp): the same file posted again is not saved twice. */
  hash?: string;
  /** Set when the expense was picked up from an FCL WhatsApp group message. */
  wa?: { id: string; g: string; who: string; t: number; paid: string };
}

