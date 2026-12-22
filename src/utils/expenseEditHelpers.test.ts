import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEditableExpensePatch,
  canEditExpenseStatus,
  extractChangedExpenseFields,
  formatBankAccountOptionLabel,
  hasExpenseEditPermission,
  normalizeExpenseStatus,
  resolveInitialExpenseStatus,
  validateExpenseEditInput,
} from './expenseEditHelpers.ts';
import type {
  BankAccountMaster,
  ExpenseCategoryMaster,
  ExpenseRegister,
  PropertyMaster,
} from '../types/database.ts';
import type { RolePermissionRecord } from './permissions.ts';

const baseExpense: ExpenseRegister = {
  Expense_ID: 'EXP-1001',
  Voucher_No: 'VOU-2026-000001',
  Payment_Date: '2026-05-10',
  Expense_Category: 'Security',
  Expense_Subcategory: 'Guard Salary',
  Payee_Name: 'SecureGuard Services',
  Particulars: 'May 2026 day & night security shift',
  Payment_Amount: 24000,
  Payment_Mode: 'NEFT',
  Payment_Reference: 'NEFT/88123',
  Bank_Account: 'BANK-SBI-01',
  PropertyID: 'Common',
  Remarks: 'Monthly contract',
  File_Reference: 'file-001',
  Expense_Status: 'Pending Approval',
  Created_By: 'USR-ADMIN',
  Created_At: '2026-05-09T10:00:00Z',
  Approved_By: '',
  Approved_At: '',
  Cancelled_By: null,
  Cancelled_At: null,
  Cancellation_Reason: null,
};

const categories: ExpenseCategoryMaster[] = [
  {
    Category_ID: 'CAT-1',
    Category_Name: 'Security',
    Subcategory_Name: 'Guard Salary',
    Description: 'Security staff',
    Status: 'Active',
    Created_By: 'USR-ADMIN',
    Created_At: '2026-04-01',
  },
  {
    Category_ID: 'CAT-2',
    Category_Name: 'Electricity',
    Subcategory_Name: 'Common Area Bill',
    Description: 'CESC bill',
    Status: 'Active',
    Created_By: 'USR-ADMIN',
    Created_At: '2026-04-01',
  },
  {
    Category_ID: 'CAT-3',
    Category_Name: 'LegacyMisc',
    Subcategory_Name: 'Old',
    Description: 'Inactive',
    Status: 'Inactive',
    Created_By: 'USR-ADMIN',
    Created_At: '2026-04-01',
  },
];

const banks: BankAccountMaster[] = [
  {
    BankAccount_ID: 'BANK-SBI-01',
    Bank_Name: 'State Bank of India',
    Branch_Name: 'Rishra',
    Account_Name: 'Society Maint',
    Account_Number: '123456',
    IFSC_Code: 'SBIN0001',
    Account_Type: 'Savings',
    Opening_Balance: 100000,
    Current_Balance: 150000,
    Opening_Balance_Date: '2026-04-01',
    Status: 'Active',
    Remarks: '',
    Created_By: 'USR-ADMIN',
    Created_At: '2026-04-01',
  },
  {
    BankAccount_ID: 'BANK-OLD-02',
    Bank_Name: 'Old Bank',
    Branch_Name: 'Rishra',
    Account_Name: 'Closed',
    Account_Number: '999999',
    IFSC_Code: 'SBIN0002',
    Account_Type: 'Current',
    Opening_Balance: 0,
    Current_Balance: 0,
    Opening_Balance_Date: '2025-04-01',
    Status: 'Inactive',
    Remarks: '',
    Created_By: 'USR-ADMIN',
    Created_At: '2025-04-01',
  },
];

const properties: PropertyMaster[] = [
  {
    PropertyID: 'PROP-A101',
    Flat_No: 'A-101',
    Block_Tower: 'A',
    Floor_No: 1,
    Property_Type: '2BHK',
    Carpet_Area: 850,
    Allocated_Common_Area: 100,
    Structural_Area: 950,
    Super_Built_up_Area: 1100,
    Occupancy_Status: 'Self Occupied',
    Property_Status: 'Active',
    Remarks: '',
    Created_By: 'USR-ADMIN',
    Created_At: '2026-04-01',
  },
];

test('hasExpenseEditPermission follows Role_Permission dynamically for any non-Resident role', () => {
  const perms: RolePermissionRecord[] = [
    { Role: 'Admin', Module_Name: 'Expenses', Can_Edit: false },
    { Role: 'Committee', Module_Name: 'Expenses', Can_Edit: true },
    { Role: 'Accountant', Module_Name: 'Expenses', Can_Edit: 'TRUE' },
    { Role: 'Auditor', Module_Name: 'Expenses', Can_Edit: true },
    { Role: 'Resident', Module_Name: 'Expenses', Can_Edit: true },
  ];

  // Even Admin must be denied if Can_Edit is FALSE in Role_Permission
  assert.equal(hasExpenseEditPermission(perms, 'Admin'), false);
  // Committee & custom role allowed when Can_Edit is TRUE
  assert.equal(hasExpenseEditPermission(perms, 'Committee'), true);
  assert.equal(hasExpenseEditPermission(perms, 'Accountant'), true);
  assert.equal(hasExpenseEditPermission(perms, 'Auditor'), true);
  // Resident never permitted in Expense Register
  assert.equal(hasExpenseEditPermission(perms, 'Resident'), false);
  // Missing role denies by default
  assert.equal(hasExpenseEditPermission(perms, 'Guest'), false);

  // Explicit Expense Register / Expenses Register row overrides Expenses fallback when configured
  const withOverride: RolePermissionRecord[] = [
    ...perms,
    { Role: 'Accountant', Module_Name: 'Expense Register', Can_Edit: false },
    { Role: 'Committee', Module_Name: 'Expenses Register', Can_Edit: false },
    { Role: 'Supervisor', Module_Name: 'Expenses Register', Edit: true } as unknown as RolePermissionRecord,
  ];
  assert.equal(hasExpenseEditPermission(withOverride, 'Accountant'), false);
  assert.equal(hasExpenseEditPermission(withOverride, 'Committee'), false);
  assert.equal(hasExpenseEditPermission(withOverride, 'Supervisor'), true);
});

test('canEditExpenseStatus permits Draft, Pending Approval / Pending_Approval, Approved and blocks Paid & Cancelled', () => {
  assert.equal(normalizeExpenseStatus('Pending_Approval'), 'Pending Approval');
  assert.equal(canEditExpenseStatus('Draft'), true);
  assert.equal(canEditExpenseStatus('Pending Approval'), true);
  assert.equal(canEditExpenseStatus('Pending_Approval'), true);
  assert.equal(canEditExpenseStatus('Approved'), true);
  assert.equal(canEditExpenseStatus('Paid'), false);
  assert.equal(canEditExpenseStatus('Cancelled'), false);
  assert.equal(canEditExpenseStatus(''), false);
});

test('validateExpenseEditInput enforces amount, master references, duplicates, and no-op detection', () => {
  // Valid update
  const ok = validateExpenseEditInput({
    expense: baseExpense,
    payload: {
      ...baseExpense,
      Expense_Category: 'Electricity',
      Expense_Subcategory: 'Common Area Bill',
      Payment_Amount: 25500,
      PropertyID: 'PROP-A101',
      Remarks: 'Adjusted meter bill',
    },
    existingExpenses: [baseExpense],
    expenseCategories: categories,
    bankAccounts: banks,
    properties,
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.changedFields.sort(), [
    'Expense_Category',
    'Expense_Subcategory',
    'Payment_Amount',
    'PropertyID',
    'Remarks',
  ]);

  // Zero or negative amount rejected
  const zeroAmount = validateExpenseEditInput({
    expense: baseExpense,
    payload: { ...baseExpense, Payment_Amount: 0 },
    expenseCategories: categories,
    bankAccounts: banks,
  });
  assert.equal(zeroAmount.valid, false);
  assert.match(zeroAmount.error, /greater than zero/i);

  // Inactive category rejected
  const inactiveCat = validateExpenseEditInput({
    expense: baseExpense,
    payload: { ...baseExpense, Expense_Category: 'LegacyMisc' },
    expenseCategories: categories,
    bankAccounts: banks,
  });
  assert.equal(inactiveCat.valid, false);
  assert.match(inactiveCat.error, /inactive/i);

  // Inactive bank account rejected
  const inactiveBank = validateExpenseEditInput({
    expense: baseExpense,
    payload: { ...baseExpense, Bank_Account: 'BANK-OLD-02' },
    expenseCategories: categories,
    bankAccounts: banks,
  });
  assert.equal(inactiveBank.valid, false);
  assert.match(inactiveBank.error, /active society bank account/i);

  // Paid expense rejected
  const paidEdit = validateExpenseEditInput({
    expense: { ...baseExpense, Expense_Status: 'Paid' },
    payload: { ...baseExpense, Payment_Amount: 25000 },
    expenseCategories: categories,
    bankAccounts: banks,
  });
  assert.equal(paidEdit.valid, false);
  assert.match(paidEdit.error, /Paid expenses cannot be edited/i);

  // Duplicate payee + ref + amount rejected
  const otherExpense: ExpenseRegister = {
    ...baseExpense,
    Expense_ID: 'EXP-2002',
    Voucher_No: 'VOU-2026-000002',
    Payee_Name: 'CESC Limited',
    Payment_Reference: 'NEFT/999',
    Payment_Amount: 1500,
    Expense_Status: 'Approved',
  };
  const dup = validateExpenseEditInput({
    expense: baseExpense,
    payload: {
      ...baseExpense,
      Payee_Name: 'cesc limited',
      Payment_Reference: 'neft/999',
      Payment_Amount: 1500,
    },
    existingExpenses: [baseExpense, otherExpense],
    expenseCategories: categories,
    bankAccounts: banks,
  });
  assert.equal(dup.valid, false);
  assert.match(dup.error, /already exists/i);

  // No-op update rejected
  const noop = validateExpenseEditInput({
    expense: baseExpense,
    payload: { ...baseExpense },
    existingExpenses: [baseExpense],
    expenseCategories: categories,
    bankAccounts: banks,
  });
  assert.equal(noop.valid, false);
  assert.match(noop.error, /No changes detected/i);
});

test('buildEditableExpensePatch strips system fields and extractChangedExpenseFields builds clean diffs', () => {
  const dirtyInput = {
    ...baseExpense,
    Expense_ID: 'EXP-TAMPERED',
    Voucher_No: 'VOU-TAMPERED',
    Expense_Status: 'Paid',
    Approved_By: 'FAKE-APPROVER',
    Remarks: 'Updated note',
  } as unknown as Partial<Record<keyof ExpenseRegister, unknown>>;

  const patch = buildEditableExpensePatch(dirtyInput);
  assert.equal('Expense_ID' in patch, false);
  assert.equal('Voucher_No' in patch, false);
  assert.equal('Expense_Status' in patch, false);
  assert.equal('Approved_By' in patch, false);
  assert.equal(patch.Remarks, 'Updated note');

  const diff = extractChangedExpenseFields(baseExpense, patch);
  assert.deepEqual(diff.changedFields, ['Remarks']);
  assert.deepEqual(diff.oldSnapshot, { Remarks: 'Monthly contract' });
  assert.deepEqual(diff.newSnapshot, { Remarks: 'Updated note' });
});

test('formatBankAccountOptionLabel handles undefined, blank, zero, and formatted balances safely', () => {
  assert.equal(
    formatBankAccountOptionLabel(
      { BankAccount_ID: 'BANK-1', Bank_Name: 'SBI', Account_Type: 'Savings', Current_Balance: undefined as unknown as number },
      'Balance:'
    ),
    'SBI (Savings) - Balance: ₹0'
  );
  assert.equal(
    formatBankAccountOptionLabel(
      { BankAccount_ID: 'BANK-2', Bank_Name: 'HDFC', Account_Type: 'Current', Current_Balance: '' as unknown as number, Opening_Balance: 25000 },
      'স্থিতি:'
    ),
    'HDFC (Current) - স্থিতি: ₹25,000'
  );
  assert.equal(
    formatBankAccountOptionLabel(
      { BankAccount_ID: 'BANK-3', Bank_Name: 'ICICI', Account_Type: 'Savings', Current_Balance: 0, Opening_Balance: 10000 },
      'Balance:'
    ),
    'ICICI (Savings) - Balance: ₹0'
  );
  assert.equal(
    formatBankAccountOptionLabel(
      { BankAccount_ID: 'BANK-4', Current_Balance: '₹1,25,000.50' as unknown as number },
      'Balance:'
    ),
    'BANK-4 (Bank) - Balance: ₹1,25,000.5'
  );
});

test('resolveInitialExpenseStatus auto-approves Admin expenses and requires approval for non-Admin roles', () => {
  assert.equal(resolveInitialExpenseStatus('Admin'), 'Approved');
  assert.equal(resolveInitialExpenseStatus(' admin '), 'Approved');
  assert.equal(resolveInitialExpenseStatus('Accountant'), 'Pending Approval');
  assert.equal(resolveInitialExpenseStatus('Committee'), 'Pending Approval');
  assert.equal(resolveInitialExpenseStatus('Resident'), 'Pending Approval');
  assert.equal(resolveInitialExpenseStatus(undefined), 'Pending Approval');
});
