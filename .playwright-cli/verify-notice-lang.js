async (page) => {
  const results = { checks: [], consoleErrors: [], pageErrors: [] };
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

  const mockNotices = [
    {
      Notice_ID: 'NOT-001',
      Notice_Number: 'NOT-2026-0012',
      Notice_Title: 'Overhead Water Tank Cleaning & Supply Suspension',
      Notice_Category: 'Maintenance',
      Notice_Description:
        'Dear Residents,\n\nPlease be informed that scheduled cleaning and disinfection of the overhead water tanks (Blocks A & B) will be carried out on Sunday, 06-Dec-2026 from 10:00 AM to 2:00 PM.\nWater supply will remain suspended during this window. Kindly store sufficient water in advance.\n\nSecretary, Shantiniketan Abasan',
      Publish_Date: '2026-12-01',
      Expiry_Date: '2026-12-31',
      Visibility: 'All Residents',
      Created_By: 'Secretary Desk',
      Notice_Status: 'Published',
    },
  ];

  const fullModules = {
    properties: [],
    owners: [],
    ownershipHistory: [],
    tenants: [],
    rates: [],
    ratePropertyMapping: [],
    financialYears: [{ FY_ID: 'FY-2026-27', FY_Name: '2026-27', Start_Date: '2026-04-01', End_Date: '2027-03-31', Status: 'Active', Is_Current: true }],
    invoices: [],
    receipts: [],
    billWiseDetails: [],
    expenses: [],
    expenseCategories: [],
    bankAccounts: [],
    activityRequests: [],
    notices: mockNotices,
    gallery: [],
    galleryPhotos: [],
    preventiveMaintenance: [],
    rolePermissions: mockPermissions,
    accountHeads: [],
  };

  let failTranslateOnce = false;
  let apiTranslateCallCount = 0;

  await page.route('**/api/translate-notice', async (route) => {
    apiTranslateCallCount += 1;
    let body = {};
    try { body = route.request().postDataJSON() || {}; } catch {}
    if (failTranslateOnce) {
      failTranslateOnce = false;
      return route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'error', code: 'TRANSLATION_FAILED', message: 'Temporary translation service timeout.' }),
      });
    }
    if (body.targetLanguage === 'hi') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          engine: 'gemini',
          targetLanguage: 'hi',
          translatedTitle: 'ओवरहेड पानी की टंकी की सफाई और जलापूर्ति स्थगन',
          translatedCategory: 'रखरखाव',
          translatedDescription:
            'प्रिय निवासीगण,\n\nसूचित किया जाता है कि रविवार, 06-Dec-2026 को सुबह 10:00 बजे से दोपहर 2:00 बजे तक ओवरहेड पानी की टंकियों (ब्लॉक A और B) की सफाई की जाएगी।\nइस दौरान पानी की आपूर्ति बंद रहेगी। कृपया पहले से पर्याप्त पानी संग्रह कर लें।\n\nसचिव, शांतिनिकेतन आबासन',
        }),
      });
    }
    if (body.targetLanguage === 'ta') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          engine: 'gemini',
          targetLanguage: 'ta',
          translatedTitle: 'மேல்நிலை நீர்த்தேக்கத் தொட்டி சுத்தம் மற்றும் நீர் விநியோக நிறுத்தம்',
          translatedCategory: 'பராமரிப்பு',
          translatedDescription:
            'அன்புள்ள குடியிருப்பாளர்களே,\n\nஞாயிற்றுக்கிழமை, 06-Dec-2026 காலை 10:00 மணி முதல் மதியம் 2:00 மணி வரை மேல்நிலை நீர்த்தேக்கத் தொட்டிகள் சுத்தம் செய்யப்படும்.\nஅந்த நேரத்தில் நீர் விநியோகம் நிறுத்தப்படும்.',
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'success',
        engine: 'gemini',
        targetLanguage: body.targetLanguage,
        translatedTitle: `[${body.targetLanguage}] ${body.title}`,
        translatedCategory: body.category || 'General',
        translatedDescription: `[${body.targetLanguage}] ${body.description}`,
      }),
    });
  });

  await page.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success' }) });
    }
    let body = {};
    try { body = req.postDataJSON() || {}; } catch {}
    const action = body.action || '';
    if (action === 'login') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          token: 'mock-jwt-so001-admin',
          societyCode: 'SO001',
          societyName: mockSociety.societyName,
          societyAddress: mockSociety.societyAddress,
          societyRegistrationNo: mockSociety.societyRegistrationNo,
          user: { userId: 'USR-ADMIN', fullName: 'Indra Prastha Admin', role: 'Admin', accountStatus: 'Active' },
        }),
      });
    }
    if (action === 'getMyProfile') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          profile: { UserID: 'USR-ADMIN', Login_ID: 'admin', Full_Name: 'Indra Prastha Admin', Role: 'Admin', Account_Status: 'Active' },
        }),
      });
    }
    if (action === 'getRoleDashboardData') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', data: fullModules }) });
    }
    if (action === 'getDashboardSummary') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'success',
          society: mockSociety,
          summary: { totalProperties: 0, occupiedProperties: 0, totalInvoices: 0, confirmedReceipts: 0, confirmedCollection: 0, outstandingMaintenance: 0, pendingRequests: 0, recentActivity: [] },
        }),
      });
    }
    if (action === 'getModuleData') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'success', data: fullModules[body.module] || [], pagination: { page: 1, limit: 200, total: 0, totalPages: 1 } }),
      });
    }
    if (action === 'getMyPermissions') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', data: mockPermissions }) });
    }
    if (action === 'getFundBalanceSummary') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', data: { openingBalance: 0, totalReceived: 0, totalPaid: 0, availableFund: 0, outstandingAmount: 0 } }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', data: {} }) });
  });

  await page.goto('http://localhost:3000', { waitUntil: 'networkidle' });
  await page.getByPlaceholder('e.g. SO001').fill('SO001');
  await page.getByPlaceholder('Enter your Login ID').fill('admin');
  await page.getByPlaceholder('Enter your password').fill('Admin@123');
  await page.getByRole('button', { name: /Sign In/i }).click();

  await page.getByTestId('dashboard-active-notices').waitFor({ state: 'visible', timeout: 8000 });
  await page.getByText('Overhead Water Tank Cleaning & Supply Suspension').first().click();

  const modal = page.getByTestId('notice-detail-modal');
  await modal.waitFor({ state: 'visible', timeout: 5000 });

  const select = page.getByTestId('notice-language-select');
  await select.waitFor({ state: 'visible', timeout: 5000 });

  const optionCount = await select.locator('option').count();
  assert(optionCount === 24, `Dropdown exposes 24 options (Original + English + 22 Eighth Schedule languages); got ${optionCount}`);

  const optTexts = await select.locator('option').allInnerTexts();
  for (const requiredLang of ['Assamese', 'Bengali', 'Bodo', 'Dogri', 'Gujarati', 'Hindi', 'Kannada', 'Kashmiri', 'Konkani', 'Maithili', 'Malayalam', 'Manipuri (Meitei)', 'Marathi', 'Nepali', 'Odia', 'Punjabi', 'Sanskrit', 'Santali', 'Sindhi', 'Tamil', 'Telugu', 'Urdu']) {
    assert(optTexts.some((t) => t.includes(requiredLang)), `Constitutional language present: ${requiredLang}`);
  }

  // Test error + Retry recovery
  failTranslateOnce = true;
  await select.selectOption('hi');
  await page.getByTestId('notice-translation-error').waitFor({ state: 'visible', timeout: 5000 });
  assert(true, 'Error banner shown honestly when translation service fails');
  await page.getByTestId('notice-translation-error').getByRole('button', { name: /Retry/i }).click();

  await page.getByTestId('notice-translated-banner').waitFor({ state: 'visible', timeout: 5000 });
  const bodyHi = await page.getByTestId('notice-detail-body').innerText();
  const titleHi = await page.locator('#notice-detail-modal-title').innerText();
  assert(titleHi.includes('ओवरहेड पानी की टंकी की सफाई'), 'Modal title translated to Hindi');
  assert(bodyHi.includes('प्रिय निवासीगण'), 'Modal body translated to Hindi');
  await page.screenshot({ path: '.playwright-cli/notice-desktop-hindi.png' });

  // Verify cache hit on repeat selection (Original -> Hindi does not hit API again)
  const callsBeforeSwitch = apiTranslateCallCount;
  await page.getByTestId('notice-translated-banner').getByRole('button', { name: /View Original/i }).click();
  const titleOrig = await page.locator('#notice-detail-modal-title').innerText();
  assert(titleOrig.includes('Overhead Water Tank Cleaning'), 'View Original restores original notice text');
  await select.selectOption('hi');
  await page.getByTestId('notice-translated-banner').waitFor({ state: 'visible', timeout: 5000 });
  assert(apiTranslateCallCount === callsBeforeSwitch, 'Re-selecting Hindi serves cached translation with zero extra API call');

  // Switch to Tamil & capture mobile view (390x844)
  await select.selectOption('ta');
  await page.getByText('மேல்நிலை நீர்த்தேக்கத் தொட்டி').first().waitFor({ timeout: 5000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await new Promise((r) => setTimeout(r, 150));
  const clippedOnMobile = await modal.evaluate((el) => {
    const card = el.firstElementChild;
    const sel = el.querySelector('[data-testid="notice-language-select"]');
    if (!card || !sel) return true;
    const cRect = card.getBoundingClientRect();
    const sRect = sel.getBoundingClientRect();
    return sRect.right > cRect.right + 1 || sRect.left < cRect.left - 1;
  });
  assert(!clippedOnMobile, 'Language selector fits cleanly inside 390px mobile modal without clipping');
  await page.screenshot({ path: '.playwright-cli/notice-mobile-tamil.png' });

  return JSON.stringify(results, null, 2);
}
