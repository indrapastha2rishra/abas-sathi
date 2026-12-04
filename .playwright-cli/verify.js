async (page) => {
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  const savedCalls = [];
  let savedConfirmedCount = 0;

  const state = {
    properties: [
      { PropertyID: 'PROP-101', Flat_No: 'A-101', Block_Tower: 'Tower A', Floor_No: 1, Property_Type: '3BHK', Carpet_Area: 950, Allocated_Common_Area: 200, Structural_Area: 100, Super_Built_up_Area: 1250, Occupancy_Status: 'Owner Occupied', Property_Status: 'Active' },
      { PropertyID: 'PROP-102', Flat_No: 'A-102', Block_Tower: 'Tower A', Floor_No: 1, Property_Type: '2BHK', Carpet_Area: 750, Allocated_Common_Area: 150, Structural_Area: 80, Super_Built_up_Area: 980, Occupancy_Status: 'Owner Occupied', Property_Status: 'Active' },
    ],
    owners: [
      { OwnerID: 'OWN-101', Owner_Name: 'Ramesh Chatterjee', Mobile_No: '9830011122', Email_ID: 'ramesh@example.com', Status: 'Active' },
      { OwnerID: 'OWN-102', Owner_Name: 'Suman Sen', Mobile_No: '9830022233', Email_ID: 'suman@example.com', Status: 'Active' },
    ],
    ownershipHistory: [
      { Ownership_ID: 'OWNR-101', PropertyID: 'PROP-101', OwnerID: 'OWN-101', Ownership_Status: 'Current', Start_Date: '2024-04-01' },
      { Ownership_ID: 'OWNR-102', PropertyID: 'PROP-102', OwnerID: 'OWN-102', Ownership_Status: 'Current', Start_Date: '2024-04-01' },
    ],
    tenants: [],
    rates: [
      { RateID: 'RATE-1', Purpose: 'Maintenance', Area_Basis: 'Super Built-up Area', Calculation_Method: 'Area_Based', Rate_Per_SqFt_Unit: 3, Status: 'Active' },
    ],
    ratePropertyMapping: [],
    financialYears: [
      { FY_ID: 'FY26-27', FY_Label: '2026-27', Start_Date: '2026-04-01', End_Date: '2027-03-31', Is_Current: 'TRUE', Status: 'Active' },
    ],
    bankAccounts: [
      { BankAccount_ID: 'BANK-01', Bank_Name: 'SBI Society Main', Account_Number: '30123456789', IFSC_Code: 'SBIN0001234', Account_Type: 'Savings', Opening_Balance: 100000, Current_Balance: 125000, Status: 'Active', Is_Default: 'TRUE' },
      { BankAccount_ID: 'BANK-02', Bank_Name: 'HDFC Reserve Fund', Account_Number: '50100998877', IFSC_Code: 'HDFC0000456', Account_Type: 'Current', Opening_Balance: 50000, Current_Balance: 50000, Status: 'Active', Is_Default: 'FALSE' },
    ],
    invoices: [
      {
        InvoiceID: 'INV-2026-001',
        Invoice_Number: 'SO001/MNT/26-27/0001',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OWNR-101',
        OwnerID: 'OWN-101',
        Purpose: 'Maintenance',
        Billing_Date: '2026-05-01',
        Bill_Period_From: '2026-05-01',
        Bill_Period_To: '2026-05-31',
        Due_Date: '2026-05-15',
        Charge_Amount: 3750,
        Late_Fee: 0,
        Discount_Amount: 0,
        Adjustment_Amount: 0,
        Net_Charge_Amount: 3750,
        Paid_Amount: 1000,
        Outstanding_Amount: 2750,
        Invoice_Status: 'Partially Paid',
      },
      {
        InvoiceID: 'INV-2026-002',
        Invoice_Number: 'SO001/ELE/26-27/0001',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OWNR-101',
        OwnerID: 'OWN-101',
        Purpose: 'Electricity',
        Billing_Date: '2026-05-05',
        Bill_Period_From: '2026-05-01',
        Bill_Period_To: '2026-05-31',
        Due_Date: '2026-05-20',
        Charge_Amount: 1250,
        Late_Fee: 0,
        Discount_Amount: 0,
        Adjustment_Amount: 0,
        Net_Charge_Amount: 1250,
        Paid_Amount: 0,
        Outstanding_Amount: 1250,
        Invoice_Status: 'Pending',
      },
    ],
    receipts: [
      {
        Transaction_ID: 'TXN-CONF-001',
        Receipt_Number: 'RCT-2026-000001',
        Date_Of_Received: '2026-05-05',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OWNR-101',
        OwnerID: 'OWN-101',
        'Flat No.': 'A-101',
        'Owner Name': 'Ramesh Chatterjee',
        Received_Amount: 1000,
        Received_Mode: 'NEFT',
        Received_Reference: 'NEFT-OLD-101',
        Bank_Account: 'BANK-01',
        Unallocated_Amount: 0,
        Remarks: 'Part payment',
        File_Reference: '',
        Created_By: 'USR-ADMIN',
        Created_At: '2026-05-05T10:00:00Z',
        Receipt_Status: 'Confirmed',
      },
      {
        Transaction_ID: 'TXN-PEND-999',
        Receipt_Number: 'PEND-999',
        Date_Of_Received: '2026-05-06',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OWNR-101',
        OwnerID: 'OWN-101',
        'Flat No.': 'A-101',
        'Owner Name': 'Ramesh Chatterjee',
        Received_Amount: 500,
        Received_Mode: 'UPI',
        Received_Reference: 'UPI-PEND-999',
        Bank_Account: 'BANK-01',
        Unallocated_Amount: 500,
        Remarks: 'Pending verification — must not count in Previously_Paid',
        File_Reference: '',
        Created_By: 'USR-RES',
        Created_At: '2026-05-06T10:00:00Z',
        Receipt_Status: 'Pending Verification',
      },
    ],
    billWiseDetails: [
      {
        Allocation_ID: 'ALLOC-OLD-001',
        Transaction_ID: 'TXN-CONF-001',
        InvoiceID: 'INV-2026-001',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OWNR-101',
        OwnerID: 'OWN-101',
        Invoice_Number: 'SO001/MNT/26-27/0001',
        Invoice_Amount: 3750,
        Previously_Paid: 0,
        Outstanding_Before: 3750,
        Allocated_Amount: 1000,
        Outstanding_After: 2750,
        Allocation_Date: '2026-05-05',
        Remarks: 'Confirmed part payment',
        Created_By: 'USR-ADMIN',
        Created_At: '2026-05-05T10:00:00Z',
      },
      {
        Allocation_ID: 'ALLOC-PEND-999',
        Transaction_ID: 'TXN-PEND-999',
        InvoiceID: 'INV-2026-001',
        PropertyID: 'PROP-101',
        Ownership_ID: 'OWNR-101',
        OwnerID: 'OWN-101',
        Invoice_Number: 'SO001/MNT/26-27/0001',
        Invoice_Amount: 3750,
        Previously_Paid: 1000,
        Outstanding_Before: 2750,
        Allocated_Amount: 500,
        Outstanding_After: 2250,
        Allocation_Date: '2026-05-06',
        Remarks: 'Unverified allocation',
        Created_By: 'USR-RES',
        Created_At: '2026-05-06T10:00:00Z',
      },
    ],
    notices: [
      {
        Notice_ID: 'NOT-2026-001',
        Notice_Number: 'NTC/26-27/012',
        Notice_Category: 'Maintenance',
        Notice_Title: 'Overhead Water Tank Cleaning Schedule',
        Notice_Description: 'Water supply will be suspended tomorrow from 10 AM to 1 PM for overhead tank cleaning.',
        Publish_Date: '2026-12-01',
        Expiry_Date: '2027-03-31',
        Visibility: 'All Residents',
        Notice_Status: 'Active',
        Status: 'Active',
        Created_By: 'Society Secretary',
      },
    ],
    rolePermissions: [
      { Permission_ID: 'P0', Role: 'Admin', Module_Name: 'Dashboard', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P1', Role: 'Admin', Module_Name: 'Properties & Residents', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P2', Role: 'Admin', Module_Name: 'Owner Management', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P3', Role: 'Admin', Module_Name: 'Ownership History', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P4', Role: 'Admin', Module_Name: 'Maintenance & Invoices', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P5', Role: 'Admin', Module_Name: 'Payments', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P5B', Role: 'Admin', Module_Name: 'Fund Inflow', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P6', Role: 'Admin', Module_Name: 'Bill Wise Details', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P7', Role: 'Admin', Module_Name: 'Bank Accounts', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P8', Role: 'Admin', Module_Name: 'Notices', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P9', Role: 'Admin', Module_Name: 'Financial Year Management', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
      { Permission_ID: 'P10', Role: 'Admin', Module_Name: 'Reports', Can_View: 'TRUE', Can_Create: 'TRUE', Can_Edit: 'TRUE', Can_Delete: 'TRUE', Can_Approve: 'TRUE', Can_Export: 'TRUE' },
    ],
  };

  await page.route('https://script.google.com/**', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    const action = body.action;
    const json = (obj) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(obj) });

    if (action === 'login') {
      return json({
        status: 'success',
        token: 'mock-admin-token-2026',
        expiresIn: 21600,
        user: {
          userId: 'USR-ADMIN',
          loginId: 'admin@abassathi.in',
          fullName: 'Subrata Mukherjee',
          email: 'admin@abassathi.in',
          mobile: '9830099999',
          role: 'Admin',
          accountStatus: 'Active',
          societyName: 'Greenview Residency',
          societyAddress: '14 Park Street, Kolkata',
          societyRegistrationNo: 'REG-2024-889',
        },
      });
    }
    if (action === 'updateLoginActivity') return json({ status: 'success' });
    if (action === 'getMyPermissions') {
      return json({ status: 'success', data: state.rolePermissions, pagination: { page: 1, limit: 200, total: state.rolePermissions.length, totalPages: 1 } });
    }
    if (action === 'getModuleData') {
      const rows = state[body.module] || [];
      return json({ status: 'success', data: rows, pagination: { page: 1, limit: 200, total: rows.length, totalPages: 1 } });
    }
    if (action === 'getModulePeriodPage') {
      const rows = state[body.module] || [];
      return json({ status: 'success', data: rows, pagination: { page: 1, limit: 50, total: rows.length, totalPages: 1 } });
    }
    if (action === 'getRoleDashboardData') {
      return json({
        status: 'success',
        data: {
          properties: state.properties,
          owners: state.owners,
          ownershipHistory: state.ownershipHistory,
          tenants: state.tenants,
          rates: state.rates,
          financialYears: state.financialYears,
          invoices: state.invoices,
          receipts: state.receipts,
          billWiseDetails: state.billWiseDetails,
          expenses: [],
          bankAccounts: state.bankAccounts,
          activityRequests: [],
          notices: state.notices,
          gallery: [],
          galleryPhotos: [],
          preventiveMaintenance: [],
        },
      });
    }
    if (action === 'getDashboardSummary') {
      return json({
        status: 'success',
        society: {
          societyCode: 'SO001',
          societyName: 'Greenview Residency',
          societyAddress: '14 Park Street, Kolkata',
          societyRegistrationNo: 'REG-2024-889',
        },
        summary: {},
      });
    }
    if (action === 'translateNotice') {
      return json({ status: 'error', code: 'UNSUPPORTED_ACTION', message: 'Unsupported action' });
    }
    if (action === 'recordConfirmedPayment') {
      savedConfirmedCount += 1;
      savedCalls.push(body);
      const txnId = `TXN-2026-${String(savedConfirmedCount).padStart(4, '0')}`;
      const receiptNo = `RCT-2026-${String(savedConfirmedCount + 1).padStart(6, '0')}`;
      const prop = state.properties.find((p) => p.PropertyID === body.propertyId) || state.properties[0];
      const own = state.owners.find((o) => o.OwnerID === body.ownerId) || state.owners[0];
      const allocs = Array.isArray(body.allocations) ? body.allocations : [];
      const totalAlloc = allocs.reduce((s, a) => s + Number(a.amount || 0), 0);
      const unalloc = Math.max(0, Number(body.amount || 0) - totalAlloc);

      const receipt = {
        Transaction_ID: txnId,
        Receipt_Number: receiptNo,
        Date_Of_Received: body.dateOfReceived,
        PropertyID: body.propertyId,
        Ownership_ID: body.ownershipId,
        OwnerID: body.ownerId,
        'Flat No.': prop.Flat_No,
        'Owner Name': own.Owner_Name,
        Received_Amount: Number(body.amount),
        Received_Mode: body.mode,
        Received_Reference: body.reference,
        Bank_Account: body.bankAccount,
        Unallocated_Amount: unalloc,
        Remarks: body.remarks || '',
        File_Reference: body.fileReference || '',
        Created_By: 'USR-ADMIN',
        Created_At: new Date().toISOString(),
        Receipt_Status: 'Confirmed',
      };
      state.receipts.unshift(receipt);

      const allocationRows = allocs.map((a, idx) => {
        const inv = state.invoices.find((i) => i.InvoiceID === a.invoiceId);
        const prevPaid = state.billWiseDetails
          .filter((b) => b.InvoiceID === a.invoiceId && state.receipts.some((r) => r.Transaction_ID === b.Transaction_ID && r.Receipt_Status === 'Confirmed'))
          .reduce((s, b) => s + Number(b.Allocated_Amount || 0), 0);
        const osBefore = Math.max(0, Number(inv.Net_Charge_Amount) - prevPaid);
        const osAfter = Math.max(0, osBefore - Number(a.amount));
        const row = {
          Allocation_ID: `ALLOC-${Date.now()}-${idx}`,
          Transaction_ID: txnId,
          InvoiceID: a.invoiceId,
          PropertyID: body.propertyId,
          Ownership_ID: body.ownershipId,
          OwnerID: body.ownerId,
          Invoice_Number: inv.Invoice_Number,
          Invoice_Amount: Number(inv.Net_Charge_Amount),
          Previously_Paid: prevPaid,
          Outstanding_Before: osBefore,
          Allocated_Amount: Number(a.amount),
          Outstanding_After: osAfter,
          Allocation_Date: body.dateOfReceived,
          Remarks: body.remarks || '',
          Created_By: 'USR-ADMIN',
          Created_At: new Date().toISOString(),
        };
        state.billWiseDetails.unshift(row);
        inv.Paid_Amount = prevPaid + Number(a.amount);
        inv.Outstanding_Amount = osAfter;
        inv.Invoice_Status = osAfter <= 0 ? 'Paid' : 'Partially Paid';
        return row;
      });

      return json({
        status: 'success',
        data: {
          transactionId: txnId,
          receiptNo,
          bankAccount: body.bankAccount,
          unallocated: unalloc,
          receipt,
          allocationRows,
        },
      });
    }

    return json({ status: 'success', data: [] });
  });

  const assertModalFitsViewport = async (testId, label) => {
    const metrics = await page.evaluate((tid) => {
      const overlay = document.querySelector(`[data-testid="${tid}"]`);
      const dialog = overlay?.firstElementChild;
      if (!overlay || !dialog) return { ok: false, reason: 'missing element' };
      const r = dialog.getBoundingClientRect();
      return {
        ok:
          r.left >= 0 &&
          r.top >= 0 &&
          r.right <= window.innerWidth + 1 &&
          r.bottom <= window.innerHeight + 1 &&
          document.documentElement.scrollWidth <= window.innerWidth + 1,
        vw: window.innerWidth,
        vh: window.innerHeight,
        rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        docScrollW: document.documentElement.scrollWidth,
      };
    }, testId);
    if (!metrics.ok) {
      throw new Error(`Layout overflow/clipping in ${label}: ` + JSON.stringify(metrics));
    }
    return metrics;
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://localhost:3000/abas-sathi/');

  await page.getByLabel('Society Code').fill('SO001');
  await page.getByLabel('Login ID').fill('admin@abassathi.in');
  await page.getByPlaceholder('Enter your password').fill('Admin@12345678');
  await page.getByRole('button', { name: 'Sign In' }).click();

  // ---------------- REQUEST A VERIFICATION ----------------
  await page.getByText('Read full notice →').first().click();
  const modal = page.getByTestId('notice-detail-modal');
  await modal.waitFor({ state: 'visible', timeout: 10000 });

  const originalTitle = await page.locator('#notice-detail-modal-title').innerText();
  const originalBody = await page.getByTestId('notice-detail-body').innerText();

  await page.getByTestId('notice-language-select').selectOption('hi');
  await page.getByTestId('notice-translated-banner').waitFor({ state: 'visible', timeout: 15000 });

  if ((await page.getByTestId('notice-translation-error').count()) > 0) {
    throw new Error('Unexpected notice translation error: ' + (await page.getByTestId('notice-translation-error').innerText()));
  }

  const hindiTitle = await page.locator('#notice-detail-modal-title').innerText();
  const hindiBody = await page.getByTestId('notice-detail-body').innerText();
  if (hindiTitle !== originalTitle) {
    throw new Error(`Title modified! Expected "${originalTitle}", got "${hindiTitle}"`);
  }
  if (!/[\u0900-\u097F]/.test(hindiBody)) {
    throw new Error(`Notice description did not translate to Devanagari: "${hindiBody}"`);
  }

  const noticeDesktopLayout = await assertModalFitsViewport('notice-detail-modal', 'notice-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  const noticeMobileLayout = await assertModalFitsViewport('notice-detail-modal', 'notice-mobile');

  await page.getByTestId('notice-language-select').selectOption('original');
  const restoredBody = await page.getByTestId('notice-detail-body').innerText();
  if (restoredBody.trim() !== originalBody.trim()) {
    throw new Error('Original notice description not restored');
  }

  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden', timeout: 5000 });
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---------------- REQUEST B VERIFICATION ----------------
  await page.getByRole('button', { name: 'Record Payment' }).first().click();
  await page.getByTestId('record-property-select').waitFor({ state: 'visible', timeout: 10000 });
  await page.getByTestId('record-property-select').selectOption('PROP-101');
  await page.getByTestId('record-date-input').fill('2026-05-12');
  await page.getByTestId('record-bank-select').selectOption('BANK-01');

  await page.locator('input[type="checkbox"]').first().check();
  const autoAmt = await page.getByTestId('record-amount-input').inputValue();
  if (autoAmt !== '2750.00') {
    throw new Error(`Expected auto-filled amount 2750.00 (ignoring pending 500), got "${autoAmt}"`);
  }

  await page.getByTestId('record-amount-input').fill('3000');
  await page.getByTestId('record-mode-select').selectOption('NEFT');
  await page.getByTestId('record-ref-input').fill('NEFT2605128899');
  await page.getByTestId('record-remarks-input').fill('Initial remark');

  await page.getByTestId('record-payment-submit-btn').click();
  const previewModal = page.getByTestId('record-payment-preview-modal');
  await previewModal.waitFor({ state: 'visible', timeout: 10000 });

  if (savedConfirmedCount !== 0) {
    throw new Error('DB write occurred before Confirm & Save Payment!');
  }

  const previewText = await previewModal.innerText();
  if (!previewText.includes('A-101') || !previewText.includes('Ramesh Chatterjee') || !previewText.includes('SO001/MNT/26-27/0001')) {
    throw new Error('Preview modal missing Flat/Owner/Invoice details');
  }
  if (!previewText.includes('1000.00') || !previewText.includes('2750.00') || !previewText.includes('250.00')) {
    throw new Error('Preview modal missing Previously Paid / Allocated / Unallocated amounts');
  }

  const previewDesktopLayout = await assertModalFitsViewport('record-payment-preview-modal', 'preview-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  const previewMobileLayout = await assertModalFitsViewport('record-payment-preview-modal', 'preview-mobile');
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByTestId('record-payment-back-btn').click();
  await previewModal.waitFor({ state: 'hidden', timeout: 5000 });

  if ((await page.getByTestId('record-ref-input').inputValue()) !== 'NEFT2605128899') {
    throw new Error('Back to Edit lost reference value');
  }
  await page.getByTestId('record-remarks-input').fill('Verified & approved by Admin');

  await page.getByTestId('record-payment-submit-btn').click();
  await previewModal.waitFor({ state: 'visible', timeout: 10000 });
  await page.getByTestId('record-payment-confirm-btn').click();

  await page.getByTestId('record-payment-success').waitFor({ state: 'visible', timeout: 15000 });
  if (savedConfirmedCount !== 1) {
    throw new Error(`Expected 1 saved call, got ${savedConfirmedCount}`);
  }

  const p = savedCalls[0];
  if (
    p.dateOfReceived !== '2026-05-12' ||
    p.remarks !== 'Verified & approved by Admin' ||
    p.bankAccount !== 'BANK-01' ||
    p.propertyId !== 'PROP-101' ||
    p.ownershipId !== 'OWNR-101' ||
    p.ownerId !== 'OWN-101' ||
    Number(p.allocations?.[0]?.amount) !== 2750
  ) {
    throw new Error('Unexpected saved payload: ' + JSON.stringify(p));
  }

  const receiptNo = await page.getByTestId('saved-receipt-number').innerText();
  const txnId = await page.getByTestId('saved-transaction-id').innerText();
  if (!receiptNo.startsWith('RCT-') || !txnId.startsWith('TXN-')) {
    throw new Error(`Unexpected IDs: ${receiptNo} / ${txnId}`);
  }

  if (pageErrors.length > 0) throw new Error('pageerror: ' + pageErrors.join(' | '));
  if (consoleErrors.length > 0) throw new Error('console.error: ' + consoleErrors.join(' | '));

  return {
    ok: true,
    hindiTitle,
    hindiBody,
    receiptNo,
    txnId,
    noticeDesktopLayout,
    noticeMobileLayout,
    previewDesktopLayout,
    previewMobileLayout,
  };
}
