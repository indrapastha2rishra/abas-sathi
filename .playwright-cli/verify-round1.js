async (page) => {
  const results = { checks: [], consoleErrors: [], pageErrors: [], metrics: {} };
  const assert = (cond, msg) => {
    if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
    results.checks.push('PASS: ' + msg);
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('favicon.ico')) results.consoleErrors.push(txt);
    }
  });
  page.on('pageerror', (err) => results.pageErrors.push(String(err)));

  await page.setViewportSize({ width: 1440, height: 900 });

  let failDashboardCount = 0;
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  const mockSociety = {
    societyCode: 'SO001',
    societyName: 'Shantiniketan Abasan',
    societyAddress: '14 Park Avenue, Kolkata 700019',
    societyRegistrationNo: 'S/IL/2024/8891',
  };

  const mockPermissions = [
    'Dashboard', 'Properties & Residents', 'Owner Management', 'Ownership History',
    'Tenant Management', 'Maintenance & Invoices', 'Payments', 'Fund Inflow',
    'Bill Wise Details', 'Expenses', 'Activity Requests', 'Notices', 'Gallery',
    'Preventive Maintenance', 'Reports', 'Financial Year Management', 'Account Heads',
    'Bank Accounts', 'User Management', 'Role Permission Management', 'Settings',
    'Audit Log', 'Financial Transactions',
  ].map((mod, idx) => ({
    Permission_ID: `PERM-${idx + 1}`,
    Role: 'Admin',
    Module_Name: mod,
    Can_View: true,
    Can_Create: true,
    Can_Edit: true,
    Can_Delete: true,
    Can_Approve: true,
  }));

  const mockProperties = [
    {
      PropertyID: 'PROP-001',
      Flat_No: '101',
      Block_Tower: 'A',
      Floor_No: 1,
      Property_Type: '3BHK',
      Carpet_Area: 950,
      Allocated_Common_Area: 120,
      Structural_Area: 1070,
      Super_Built_up_Area: 1250,
      Occupancy_Status: 'Self Occupied',
      Property_Status: 'Active',
    },
    {
      PropertyID: 'PROP-002',
      Flat_No: '102',
      Block_Tower: 'A',
      Floor_No: 1,
      Property_Type: '2BHK',
      Carpet_Area: 780,
      Allocated_Common_Area: 100,
      Structural_Area: 880,
      Super_Built_up_Area: 1000,
      Occupancy_Status: 'Self Occupied',
      Property_Status: 'Active',
    },
  ];

  const mockOwners = [
    {
      OwnerID: 'OWN-001',
      Owner_Name: 'Anirban Sen',
      Mobile_No: '9830011223',
      Email_ID: 'anirban@example.com',
      Owner_Address: 'Flat 101, Block A, Shantiniketan Abasan',
      Owner_Status: 'Active',
    },
    {
      OwnerID: 'OWN-002',
      Owner_Name: 'Rina Das',
      Mobile_No: '9830099887',
      Email_ID: 'rina@example.com',
      Owner_Address: 'Flat 102, Block A, Shantiniketan Abasan',
      Owner_Status: 'Active',
    },
  ];

  const mockOwnerships = [
    {
      Ownership_ID: 'OSH-001',
      PropertyID: 'PROP-001',
      OwnerID: 'OWN-001',
      Ownership_Type: 'Sole',
      Ownership_Share: 100,
      Ownership_Start_Date: '2024-01-01',
      Ownership_End_Date: null,
      Ownership_Status: 'Current',
    },
    {
      Ownership_ID: 'OSH-002',
      PropertyID: 'PROP-002',
      OwnerID: 'OWN-002',
      Ownership_Type: 'Sole',
      Ownership_Share: 100,
      Ownership_Start_Date: '2024-01-01',
      Ownership_End_Date: null,
      Ownership_Status: 'Current',
    },
  ];

  const mockRates = [
    {
      RateID: 'RATE-MNT-1',
      Purpose: 'Maintenance',
      Area_Basis: 'Super_Built-up_Area',
      Rate_Per_SqFt_Unit: 2.5,
      Effective_From: '2025-04-01',
      Effective_To: null,
      Calculation_Method: 'Area × Rate',
      Applicable_To: 'All Properties',
      Status: 'Active',
    },
  ];

  const mockFinancialYears = [
    {
      FY_ID: 'FY-2026-27',
      FY_Name: '2026-27',
      Start_Date: '2026-04-01',
      End_Date: '2027-03-31',
      Status: 'Active',
      Is_Current: true,
    },
  ];

  const nowDate = new Date();
  const curMonth = nowDate.getMonth() + 1;
  const curYear = nowDate.getFullYear();
  const ym = `${curYear}-${String(curMonth).padStart(2, '0')}`;

  const mockInvoices = [
    {
      InvoiceID: 'INV-001',
      Invoice_Number: 'SO001/MNT/26-27/0001',
      Billing_Date: `${ym}-01`,
      Bill_Period_From: `${ym}-01`,
      Bill_Period_To: `${ym}-28`,
      Due_Date: `${ym}-15`,
      Ownership_ID: 'OSH-001',
      PropertyID: 'PROP-001',
      OwnerID: 'OWN-001',
      Purpose: 'Maintenance',
      Flat_Number: '101',
      Owner_Name: 'Anirban Sen',
      RateID: 'RATE-MNT-1',
      Rate_Per_SqFt_Unit: 2.5,
      Area_Basis: 'Super_Built-up_Area',
      Area_SqFt: 1250,
      Quantity: 1,
      Unit_Of_Measure: 'Sq.Ft.',
      Charge_Amount: 3500.75,
      Late_Fee: 0,
      Discount_Amount: -0.25,
      Adjustment_Amount: 0,
      Net_Charge_Amount: 3501,
      Paid_Amount: 2000,
      Outstanding_Amount: 1501,
      Calculation_Method: 'Area × Rate',
      Invoice_Description: 'Monthly Society Maintenance',
      Invoice_Status: 'Partially Paid',
    },
  ];

  const mockReceipts = [
    {
      Transaction_ID: 'TXN-001',
      Receipt_Number: 'RCT-2026-0001',
      Date_Of_Received: `${ym}-12`,
      PropertyID: 'PROP-001',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWN-001',
      Flat_No: '101',
      Owner_Name: 'Anirban Sen',
      Purpose: 'Maintenance',
      Received_Amount: 2000,
      Received_Mode: 'UPI',
      Received_Reference: 'UPI/61029481',
      Bank_Account: 'SBI Society Main A/C',
      Unallocated_Amount: 0,
      Remarks: 'Part payment for maintenance',
      Created_By: 'USR-ADMIN',
      Created_By_Name: 'Subrata Mukherjee',
      Created_At: `${ym}-12`,
      Receipt_Status: 'Confirmed',
    },
  ];

  const mockBillWise = [
    {
      Allocation_ID: 'ALL-001',
      Transaction_ID: 'TXN-001',
      InvoiceID: 'INV-001',
      Invoice_Number: 'SO001/MNT/26-27/0001',
      PropertyID: 'PROP-001',
      Ownership_ID: 'OSH-001',
      OwnerID: 'OWN-001',
      Invoice_Amount: 3501,
      Previously_Paid: 0,
      Outstanding_Before: 3501,
      Allocated_Amount: 2000,
      Outstanding_After: 1501,
      Allocation_Date: `${ym}-12`,
      Remarks: 'Allocated via UPI',
      Created_By: 'USR-ADMIN',
      Created_At: `${ym}-12`,
    },
  ];

  const mockExpenses = [
    {
      Expense_ID: 'EXP-001',
      Voucher_No: 'VOU-2026-0001',
      Expense_Date: `${ym}-10`,
      Payment_Date: `${ym}-10`,
      Expense_Category: 'Security',
      Payee_Name: 'Apex Guard Services',
      Particulars: 'Monthly Security Guard Wages',
      Payment_Amount: 1500,
      Payment_Mode: 'NEFT',
      Bank_Account: 'SBI Society Main A/C',
      Expense_Status: 'Paid',
    },
  ];

  const mockBankAccounts = [
    {
      Bank_Account_ID: 'BANK-SBI-01',
      Bank_Name: 'State Bank of India',
      Account_Name: 'Shantiniketan Abasan Main A/C',
      Account_Number: '309911223344',
      Account_Type: 'Bank',
      Opening_Balance: 50000,
      Current_Balance: 50500,
      Status: 'Active',
    },
  ];

  const fullModules = {
    properties: mockProperties,
    owners: mockOwners,
    ownershipHistory: mockOwnerships,
    tenants: [],
    rates: mockRates,
    ratePropertyMapping: [],
    financialYears: mockFinancialYears,
    invoices: mockInvoices,
    receipts: mockReceipts,
    billWiseDetails: mockBillWise,
    expenses: mockExpenses,
    expenseCategories: [{ Category_ID: 'ECAT-1', Category_Name: 'Security', Status: 'Active' }],
    bankAccounts: mockBankAccounts,
    activityRequests: [],
    notices: [],
    gallery: [],
    galleryPhotos: [],
    preventiveMaintenance: [],
    rolePermissions: mockPermissions,
    accountHeads: [],
  };

  await page.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success' }) });
    }
    let body = {};
    try { body = req.postDataJSON() || {}; } catch {}
    const action = body.action || '';

    if (action === 'login') {
      await delay(50);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          token: 'mock-jwt-token-so001-admin',
          societyCode: 'SO001',
          societyName: mockSociety.societyName,
          societyAddress: mockSociety.societyAddress,
          societyRegistrationNo: mockSociety.societyRegistrationNo,
          user: {
            userId: 'USR-ADMIN',
            fullName: 'Indra Prastha Admin',
            role: 'Admin',
            accountStatus: 'Active',
            propertyId: '',
            ownershipId: '',
            ownerId: '',
            emailId: 'admin@shantiniketan.org',
            mobileNo: '9830011223',
          },
        }),
      });
    }

    if (action === 'getMyProfile') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          profile: {
            UserID: 'USR-ADMIN',
            Login_ID: 'admin',
            Full_Name: 'Indra Prastha Admin',
            Email_ID: 'admin@shantiniketan.org',
            Mobile_No: '9830011223',
            Role: 'Admin',
            Account_Status: 'Active',
            PropertyID: '',
            Ownership_ID: '',
            OwnerID: '',
          },
        }),
      });
    }

    if (action === 'getRoleDashboardData') {
      await delay(90);
      if (failDashboardCount > 0) {
        failDashboardCount -= 1;
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'error', message: 'Simulated temporary sync failure' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'success', data: fullModules }),
      });
    }

    if (action === 'getDashboardSummary') {
      await delay(60);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          society: mockSociety,
          summary: {
            totalProperties: 2,
            occupiedProperties: 2,
            totalInvoices: 1,
            confirmedReceipts: 1,
            confirmedCollection: 2000,
            outstandingMaintenance: 1501,
            pendingRequests: 0,
            recentActivity: [],
          },
        }),
      });
    }

    if (action === 'getModuleData' || action === 'getModuleDataPeriod') {
      await delay(30);
      const mod = body.module;
      const rows = fullModules[mod] || [];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          data: rows,
          pagination: { page: 1, limit: 200, total: rows.length, totalPages: 1 },
        }),
      });
    }

    if (action === 'getMyPermissions') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'success', data: mockPermissions }),
      });
    }

    if (action === 'getFundBalanceSummary') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          data: {
            openingBalance: 50000,
            totalReceived: 2000,
            totalPaid: 1500,
            availableFund: 50500,
            outstandingAmount: 1501,
          },
        }),
      });
    }

    if (action === 'getReports') {
      if (body.reportType === 'receiptPayment') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            status: 'success',
            reportType: 'receiptPayment',
            data: {
              openingBalance: 50000,
              openingSource: 'Bank Account Master',
              closingBalance: 50500,
              receiptCount: 1,
              expenseCount: 1,
              receipts: mockReceipts,
              expenses: mockExpenses,
              totalReceipts: 2000,
              totalPayments: 1500,
              netCashMovement: 500,
            },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'success', data: [], summary: {} }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'success', data: {} }),
    });
  });

  // Override navigator.share & window.open for WhatsApp fallback verification
  await page.addInitScript(() => {
    try {
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: undefined,
      });
    } catch {}
    window.__openedUrls = [];
    window.open = (url) => {
      window.__openedUrls.push(String(url || ''));
      return null;
    };
  });

  await page.goto('http://localhost:3000', { waitUntil: 'networkidle' });

  // 1. Login & honest database sync progress bar
  await page.getByPlaceholder('e.g. SO001').fill('SO001');
  await page.getByPlaceholder('Enter your Login ID').fill('admin');
  await page.getByPlaceholder('Enter your password').fill('Admin@123');
  await page.getByRole('button', { name: /Sign In/i }).click();

  const syncBar = page.getByTestId('database-sync-progress');
  await syncBar.waitFor({ state: 'visible', timeout: 8000 });
  await page.getByText(/Synchronization Completed – 100%/i).waitFor({ timeout: 10000 });
  assert(true, 'Honest database sync bar shown and completed at 100%');
  await page.screenshot({ path: '.playwright-cli/r1-desktop-dashboard.png' });

  // 2. Toggle to Bengali & verify persistence across reload
  await page.getByTestId('language-switcher-btn').click();
  await page.getByText('আবাসসাথী').first().waitFor({ timeout: 5000 });
  const langStored = await page.evaluate(() => localStorage.getItem('abasSathiLanguage'));
  assert(langStored === 'bn', 'Language switched to bn and saved in localStorage');
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByText('আবাসসাথী').first().waitFor({ timeout: 6000 });
  assert(await page.evaluate(() => localStorage.getItem('abasSathiLanguage')) === 'bn', 'Bengali persisted after reload');
  await page.getByText('Shantiniketan Abasan').first().waitFor({ state: 'visible', timeout: 5000 });
  assert(true, 'Society name remained untranslated in bn mode after reload');

  // 3. Navigate to Payments -> Receipt Register while in bn mode & open Receipt Modal
  await page.getByRole('button', { name: /পেমেন্ট ও রসিদ/i }).click();
  await page.getByRole('button', { name: /মানি রসিদ রেজিস্টার/i }).click();
  await page.getByText('RCT-2026-0001').first().waitFor({ timeout: 6000 });
  await page.getByRole('button', { name: /রসিদ দেখুন|View Receipt/i }).first().click();

  const receiptModal = page.getByTestId('receipt-print-modal');
  await receiptModal.waitFor({ state: 'visible', timeout: 5000 });
  const sheetText = await page.getByTestId('receipt-half-a4-sheet').innerText();
  assert(!/[\u0980-\u09FF]/.test(sheetText), 'Receipt print preview is 100% English even when UI is bn');
  assert(sheetText.includes('Outstanding Before'), 'Receipt table displays Outstanding Before column');
  assert(!sheetText.includes('Scan to Verify'), 'Scan to Verify QR label is removed from Money Receipt');
  const qrSvgCountInSheet = await page.getByTestId('receipt-half-a4-sheet').evaluate((el) => {
    const svgs = Array.from(el.querySelectorAll('svg'));
    return svgs.filter((svg) => {
      const box = svg.getBoundingClientRect();
      const rects = svg.querySelectorAll('rect').length;
      return rects > 2 || box.width >= 32 || box.height >= 32;
    }).length;
  });
  assert(qrSvgCountInSheet === 0, 'Zero QR SVG inside Money Receipt sheet');
  assert(sheetText.includes('Honorary Treasurer'), 'Honorary Treasurer signature label shown');
  assert(sheetText.includes('Shantiniketan Abasan'), 'Society name shown under Honorary Treasurer');
  assert(!sheetText.includes('Subrata Mukherjee'), 'Creator name removed from Money Receipt signature');

  const closeBtnBoxDesktop = await page.getByTestId('receipt-modal-close-btn').boundingBox();
  const modalCardBoxDesktop = await receiptModal.locator('> div').first().boundingBox();
  assert(
    closeBtnBoxDesktop && modalCardBoxDesktop &&
    closeBtnBoxDesktop.x + closeBtnBoxDesktop.width >= modalCardBoxDesktop.x + modalCardBoxDesktop.width - 36 &&
    closeBtnBoxDesktop.y <= modalCardBoxDesktop.y + 36,
    'Close X button pinned at extreme top-right on desktop'
  );
  const tableNoOverflowDesktop = await page.getByTestId('receipt-half-a4-sheet').evaluate((el) => {
    const scroller = el.querySelector('.overflow-x-auto');
    if (!scroller) return true;
    return scroller.scrollWidth <= scroller.clientWidth + 1;
  });
  assert(tableNoOverflowDesktop, 'Desktop receipt allocation table fits all 6 columns without horizontal clipping');
  await page.screenshot({ path: '.playwright-cli/r1-desktop-receipt.png' });

  // Mobile check on Receipt Modal
  await page.setViewportSize({ width: 390, height: 844 });
  await delay(150);
  const closeBtnBoxMobile = await page.getByTestId('receipt-modal-close-btn').boundingBox();
  assert(
    closeBtnBoxMobile && closeBtnBoxMobile.x >= 0 && closeBtnBoxMobile.x + closeBtnBoxMobile.width <= 390 && closeBtnBoxMobile.y >= 0,
    'Close X button accessible & within 390px mobile viewport without clipping'
  );
  const mobileButtonsClipped = await page.getByTestId('receipt-print-modal').evaluate((el) => {
    const card = el.firstElementChild;
    if (!card) return true;
    const cardRect = card.getBoundingClientRect();
    const btns = Array.from(el.querySelectorAll('.invoice-print-controls button'));
    return btns.some((b) => {
      const r = b.getBoundingClientRect();
      return r.right > cardRect.right + 1 || r.left < cardRect.left - 1;
    });
  });
  assert(!mobileButtonsClipped, 'Mobile receipt control buttons wrap cleanly inside modal without right-edge clipping');
  await page.screenshot({ path: '.playwright-cli/r1-mobile-receipt.png' });

  // Restore desktop viewport & test WhatsApp share fallback inside Receipt Modal
  await page.setViewportSize({ width: 1440, height: 900 });
  await delay(150);
  await receiptModal.getByRole('button', { name: /WhatsApp/i }).click();
  await page.getByTestId('whatsapp-share-modal').waitFor({ state: 'visible', timeout: 5000 });
  await page.getByTestId('whatsapp-pdf-attachment').waitFor({ state: 'visible', timeout: 5000 });
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('whatsapp-share-modal').getByRole('button', { name: /Send PDF & Message on WhatsApp|WhatsApp-এ PDF ও বার্তা পাঠান|Send on WhatsApp|WhatsApp-এ পাঠান/i }).click();
  const dl = await downloadPromise;
  const dlName = dl.suggestedFilename();
  assert(/Money_Receipt_RCT-2026-0001\.pdf/i.test(dlName), 'WhatsApp fallback downloads receipt PDF: ' + dlName);
  const hintText = await page.getByTestId('whatsapp-share-hint').innerText();
  assert(
    hintText.includes('Attachment downloaded – attach it manually in WhatsApp.') ||
      hintText.includes('অ্যাটাচমেন্ট ডাউনলোড হয়েছে – অনুগ্রহ করে WhatsApp-এ ম্যানুয়ালি সংযুক্ত করুন।'),
    'WhatsApp fallback keeps modal open and shows attachment hint: ' + hintText
  );

  // Close WhatsApp + Receipt modals and confirm UI stayed Bengali
  await page.getByTestId('whatsapp-share-modal').getByRole('button', { name: /Cancel|বাতিল/i }).click();
  await page.getByTestId('receipt-modal-close-btn').click();
  assert(await page.evaluate(() => localStorage.getItem('abasSathiLanguage')) === 'bn', 'UI stayed bn after English print & WhatsApp flows');

  // 4. Monthly Receipt and Payment Statement Modal in bn mode
  await page.getByRole('button', { name: /আর্থিক হিসাব ও রিপোর্ট/i }).click();
  await page.getByRole('button', { name: /মাসিক প্রাপ্তি ও পরিশোধ বিবরণী/i }).click();
  await page.getByTestId('monthly-report-taccount').waitFor({ state: 'visible', timeout: 6000 });
  const receiptsText = await page.getByTestId('monthly-report-taccount').innerText();
  assert(receiptsText.includes('Anirban Sen – Flat 101'), 'Monthly T-account renders {Owner} – Flat {FlatNo}');
  assert(receiptsText.includes('| Maintenance | UPI'), 'Monthly T-account renders {Date} | {Purpose} | {Mode}');
  await page.getByRole('button', { name: /প্রিন্ট \/ PDF ডাউনলোড|Print\/Download PDF/i }).first().click();
  await page.getByTestId('monthly-statement-print-modal').waitFor({ state: 'visible', timeout: 5000 });
  const monthlyPrintText = await page.getByTestId('monthly-statement-print-modal').innerText();
  assert(monthlyPrintText.includes('MONTHLY RECEIPT AND PAYMENT STATEMENT'), 'Monthly print modal displays MONTHLY RECEIPT AND PAYMENT STATEMENT');
  assert(!/[\u0980-\u09FF]/.test(monthlyPrintText), 'Monthly statement print preview is 100% English when UI is bn');
  await page.screenshot({ path: '.playwright-cli/r1-desktop-monthly.png' });
  await page.getByTestId('monthly-statement-print-modal').getByRole('button', { name: /Close/i }).click();

  // 5. Switch back to English, verify Invoice Register & Generate Invoice series preview, then verify sync error -> Retry recovery
  await page.getByTestId('language-switcher-btn').click();
  await page.getByText('ABAS SATHI').first().waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: /Maintenance & Invoices/i }).click();
  await page.getByRole('button', { name: /Invoice Register/i }).click();
  await page.getByText('SO001/MNT/26-27/0001').first().waitFor({ timeout: 6000 });
  assert(true, 'Invoice Register renders formatted invoice SO001/MNT/26-27/0001');

  await page.getByRole('button', { name: /Generate Invoice/i }).first().click();
  await page.getByTestId('batch-invoice-series-preview').waitFor({ state: 'visible', timeout: 6000 });
  const seriesText = await page.getByTestId('batch-invoice-series-preview').innerText();
  assert(seriesText.includes('SO001/MNT/26-27/0002'), 'Generate Invoice previews next sequential SO001/MNT/26-27/0002');
  await page.screenshot({ path: '.playwright-cli/r1-desktop-generate-invoice.png' });

  // Test honest database sync error -> Retry recovery on fresh Sign In
  await page.getByRole('button', { name: /Sign Out/i }).click();
  await page.getByPlaceholder('e.g. SO001').waitFor({ state: 'visible', timeout: 6000 });
  failDashboardCount = 2;
  await page.getByPlaceholder('e.g. SO001').fill('SO001');
  await page.getByPlaceholder('Enter your Login ID').fill('admin');
  await page.getByPlaceholder('Enter your password').fill('Admin@123');
  await page.getByRole('button', { name: /Sign In/i }).click();

  await page.getByRole('button', { name: /Retry/i }).waitFor({ state: 'visible', timeout: 8000 });
  assert(true, 'Sync error state displays Retry button honestly');
  await page.getByRole('button', { name: /Retry/i }).click();
  await page.getByText(/Synchronization Completed – 100%/i).waitFor({ timeout: 10000 });
  assert(true, 'Retry recovers sync to 100% completion');

  return JSON.stringify(results, null, 2);
}
