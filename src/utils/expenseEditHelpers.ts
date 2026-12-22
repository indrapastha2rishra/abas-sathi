import type {
  BankAccountMaster,
  ExpenseCategoryMaster,
  ExpenseRegister,
  ExpenseStatus,
  PaymentMode,
  PropertyMaster,
  UserRole,
} from '../types/database';
import {
  hasExpenseRegisterPermission,
  type RolePermissionRecord,
} from './permissions';
import { toInvoiceAmount } from './invoiceOutstanding';

export const EDITABLE_EXPENSE_FIELDS = [
  'Payment_Date',
  'Expense_Category',
  'Expense_Subcategory',
  'Payee_Name',
  'Particulars',
  'Payment_Amount',
  'Payment_Mode',
  'Payment_Reference',
  'Bank_Account',
  'PropertyID',
  'Remarks',
  'File_Reference',
] as const;

export const SYSTEM_EXPENSE_FIELDS = [
  'Expense_ID',
  'Voucher_No',
  'Expense_Status',
  'Created_By',
  'Created_At',
  'Approved_By',
  'Approved_At',
  'Cancelled_By',
  'Cancelled_At',
  'Cancellation_Reason',
] as const;

export type EditableExpenseField = (typeof EDITABLE_EXPENSE_FIELDS)[number];
export type EditableExpensePatch = Pick<ExpenseRegister, EditableExpenseField>;

export const VALID_EXPENSE_PAYMENT_MODES: readonly PaymentMode[] = [
  'UPI',
  'NEFT',
  'IMPS',
  'Cheque',
  'Cash',
  'Card',
];

export function normalizeExpenseStatus(status: unknown): ExpenseStatus | '' {
  const raw = String(status ?? '').trim().toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
  if (!raw) return '';
  if (raw === 'draft') return 'Draft';
  if (raw === 'pending approval') return 'Pending Approval';
  if (raw === 'approved') return 'Approved';
  if (raw === 'paid') return 'Paid';
  if (raw === 'cancelled' || raw === 'canceled') return 'Cancelled';
  return '';
}

export function canEditExpenseStatus(status: unknown): boolean {
  const normalized = normalizeExpenseStatus(status);
  return normalized === 'Draft' || normalized === 'Pending Approval' || normalized === 'Approved';
}

export function resolveInitialExpenseStatus(role: UserRole | string | undefined | null): ExpenseStatus {
  return String(role ?? '').trim().toLowerCase() === 'admin' ? 'Approved' : 'Pending Approval';
}

export function hasExpenseEditPermission(
  rolePermissions: RolePermissionRecord[],
  role: UserRole | string
): boolean {
  return hasExpenseRegisterPermission(rolePermissions, role, 'Can_Edit');
}

export function toExpenseDateInputValue(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(raw)) return raw.replace(/\//g, '-');
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoMatch) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return isoMatch[1];
  }
  return raw;
}

function isValidCalendarDateYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function buildEditableExpensePatch(
  input: Partial<Record<EditableExpenseField, unknown>>
): EditableExpensePatch {
  const normalizedDate = toExpenseDateInputValue(input.Payment_Date);
  const rawProperty = String(input.PropertyID ?? '').trim();
  const normalizedProperty = !rawProperty || rawProperty.toLowerCase() === 'common' ? 'Common' : rawProperty;
  const rawRef = String(input.Payment_Reference ?? '').trim();
  const roundedAmount = Math.round(Number(input.Payment_Amount || 0) * 100) / 100;

  return {
    Payment_Date: normalizedDate,
    Expense_Category: String(input.Expense_Category ?? '').trim(),
    Expense_Subcategory: String(input.Expense_Subcategory ?? '').trim(),
    Payee_Name: String(input.Payee_Name ?? '').trim(),
    Particulars: String(input.Particulars ?? '').trim(),
    Payment_Amount: Number.isFinite(roundedAmount) ? roundedAmount : 0,
    Payment_Mode: String(input.Payment_Mode ?? '').trim() as PaymentMode,
    Payment_Reference: rawRef || 'N/A',
    Bank_Account: String(input.Bank_Account ?? '').trim(),
    PropertyID: normalizedProperty,
    Remarks: String(input.Remarks ?? '').trim(),
    File_Reference: String(input.File_Reference ?? '').trim(),
  };
}

export function extractChangedExpenseFields(
  original: Partial<ExpenseRegister>,
  nextPatch: EditableExpensePatch
): {
  changedFields: EditableExpenseField[];
  oldSnapshot: Partial<EditableExpensePatch>;
  newSnapshot: Partial<EditableExpensePatch>;
} {
  const normalizedOriginal = buildEditableExpensePatch(original);
  const changedFields: EditableExpenseField[] = [];
  const oldSnapshot: Partial<EditableExpensePatch> = {};
  const newSnapshot: Partial<EditableExpensePatch> = {};

  for (const field of EDITABLE_EXPENSE_FIELDS) {
    const oldVal = normalizedOriginal[field];
    const newVal = nextPatch[field];
    const isDifferent =
      field === 'Payment_Amount'
        ? Math.round(Number(oldVal || 0) * 100) !== Math.round(Number(newVal || 0) * 100)
        : String(oldVal ?? '').trim() !== String(newVal ?? '').trim();
    if (isDifferent) {
      changedFields.push(field);
      (oldSnapshot as Record<string, unknown>)[field] = oldVal;
      (newSnapshot as Record<string, unknown>)[field] = newVal;
    }
  }

  return { changedFields, oldSnapshot, newSnapshot };
}

export interface ValidateExpenseEditParams {
  expense: ExpenseRegister;
  payload: Partial<Record<EditableExpenseField, unknown>>;
  existingExpenses?: ExpenseRegister[];
  expenseCategories?: ExpenseCategoryMaster[];
  bankAccounts?: BankAccountMaster[];
  properties?: PropertyMaster[];
}

export interface ValidateExpenseEditResult {
  valid: boolean;
  error: string;
  patch: EditableExpensePatch;
  changedFields: EditableExpenseField[];
}

export function validateExpenseEditInput({
  expense,
  payload,
  existingExpenses = [],
  expenseCategories = [],
  bankAccounts = [],
  properties = [],
}: ValidateExpenseEditParams): ValidateExpenseEditResult {
  const patch = buildEditableExpensePatch(payload);

  if (!canEditExpenseStatus(expense.Expense_Status)) {
    const normalized = normalizeExpenseStatus(expense.Expense_Status) || String(expense.Expense_Status || 'Unknown');
    return {
      valid: false,
      error:
        normalized === 'Paid'
          ? 'Paid expenses cannot be edited directly. Use an authorized reversal or correction voucher.'
          : normalized === 'Cancelled'
          ? 'Cancelled expenses cannot be edited.'
          : `Expenses with status "${normalized}" cannot be edited.`,
      patch,
      changedFields: [],
    };
  }

  if (patch.Payment_Date && !isValidCalendarDateYmd(patch.Payment_Date)) {
    return {
      valid: false,
      error: 'Payment Date must be a valid YYYY-MM-DD date.',
      patch,
      changedFields: [],
    };
  }

  if (!patch.Expense_Category) {
    return {
      valid: false,
      error: 'Expense Category is required.',
      patch,
      changedFields: [],
    };
  }

  if (expenseCategories.length > 0) {
    const matchedCat = expenseCategories.find(
      (c) => String(c.Category_Name || '').trim().toLowerCase() === patch.Expense_Category.toLowerCase()
    );
    if (!matchedCat) {
      return {
        valid: false,
        error: 'Expense Category must be selected from Expense Category Master.',
        patch,
        changedFields: [],
      };
    }
    const activeCat = expenseCategories.some(
      (c) =>
        String(c.Category_Name || '').trim().toLowerCase() === patch.Expense_Category.toLowerCase() &&
        String(c.Status || 'Active').trim().toLowerCase() !== 'inactive'
    );
    if (!activeCat) {
      return {
        valid: false,
        error: 'Selected Expense Category is inactive.',
        patch,
        changedFields: [],
      };
    }
  }

  if (!patch.Payee_Name) {
    return {
      valid: false,
      error: 'Payee Name is required.',
      patch,
      changedFields: [],
    };
  }

  if (!patch.Particulars) {
    return {
      valid: false,
      error: 'Particulars are required.',
      patch,
      changedFields: [],
    };
  }

  if (!Number.isFinite(patch.Payment_Amount) || patch.Payment_Amount <= 0) {
    return {
      valid: false,
      error: 'Payment Amount must be greater than zero.',
      patch,
      changedFields: [],
    };
  }

  if (!VALID_EXPENSE_PAYMENT_MODES.includes(patch.Payment_Mode)) {
    return {
      valid: false,
      error: 'Select a valid Payment Mode.',
      patch,
      changedFields: [],
    };
  }

  if (patch.Payment_Mode !== 'Cash' && !patch.Bank_Account) {
    return {
      valid: false,
      error: 'Bank Account is required for non-cash expense payments.',
      patch,
      changedFields: [],
    };
  }

  if (bankAccounts.length > 0 && patch.Bank_Account) {
    const activeBank = bankAccounts.some(
      (b) =>
        String(b.BankAccount_ID || '').trim() === patch.Bank_Account &&
        String(b.Status || 'Active').trim().toLowerCase() === 'active'
    );
    if (!activeBank) {
      return {
        valid: false,
        error: 'Select an active society Bank Account from Bank Account Master.',
        patch,
        changedFields: [],
      };
    }
  }

  if (properties.length > 0 && patch.PropertyID && patch.PropertyID.toLowerCase() !== 'common') {
    const validProperty = properties.some(
      (p) =>
        String(p.PropertyID || '').trim().toLowerCase() === patch.PropertyID.toLowerCase() &&
        String(p.Property_Status || 'Active').trim().toLowerCase() !== 'inactive'
    );
    if (!validProperty) {
      return {
        valid: false,
        error: 'Selected PropertyID must be "Common" or an active flat from Property Master.',
        patch,
        changedFields: [],
      };
    }
  }

  if (patch.Payment_Reference && patch.Payment_Reference.toUpperCase() !== 'N/A') {
    const duplicate = existingExpenses.find(
      (item) =>
        String(item.Expense_ID || '').trim() !== String(expense.Expense_ID || '').trim() &&
        normalizeExpenseStatus(item.Expense_Status) !== 'Cancelled' &&
        String(item.Payment_Reference || '').trim().toLowerCase() === patch.Payment_Reference.toLowerCase() &&
        String(item.Payee_Name || '').trim().toLowerCase() === patch.Payee_Name.toLowerCase() &&
        Math.round(Number(item.Payment_Amount || 0) * 100) === Math.round(patch.Payment_Amount * 100)
    );
    if (duplicate) {
      return {
        valid: false,
        error: 'An expense with the same payee, payment reference, and amount already exists.',
        patch,
        changedFields: [],
      };
    }
  }

  const { changedFields } = extractChangedExpenseFields(expense, patch);
  if (changedFields.length === 0) {
    return {
      valid: false,
      error: 'No changes detected in this expense record.',
      patch,
      changedFields: [],
    };
  }

  return {
    valid: true,
    error: '',
    patch,
    changedFields,
  };
}

export function formatBankAccountOptionLabel(
  bank: Partial<BankAccountMaster>,
  balanceLabel = 'Balance:'
): string {
  const bankName = String(bank.Bank_Name || bank.Account_Name || bank.BankAccount_ID || 'Bank Account').trim();
  const accountType = String(bank.Account_Type || 'Bank').trim();
  const hasCurrent =
    bank.Current_Balance !== undefined &&
    bank.Current_Balance !== null &&
    String(bank.Current_Balance).trim() !== '';
  const rawBalance = hasCurrent ? bank.Current_Balance : (bank.Opening_Balance ?? 0);
  const formattedBalance = toInvoiceAmount(rawBalance).toLocaleString('en-IN', {
    maximumFractionDigits: 2,
  });
  return `${bankName} (${accountType}) - ${balanceLabel} ₹${formattedBalance}`;
}
