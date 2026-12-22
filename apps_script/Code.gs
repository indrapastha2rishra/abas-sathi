/**
 * ABAS SATHI — Authentication, user administration and KYC backend.
 * Google Apps Script Web App. All authorization is enforced server-side.
 *
 * Required Central Master tabs:
 *   Society Master: Society_Code, Society_Status, Database_ID, Society_Name
 *   Society User Access: Society_Code, Login_ID, UserID, Full_Name, Email_ID,
 *     Mobile_No, Role, PropertyID, Account_Status, Password_Salt, Password_Hash
 *
 * Add these optional columns to Society User Access (the code can append them):
 *   Profile_Address, Emergency_Contact, KYC_Status, KYC_Documents,
 *   Created_At, Created_By, Approved_At, Approved_By, Last_Login,
 *   Password_Changed_At
 *
 * Deploy: Execute as Me; access: Anyone (required for static GitHub Pages).
 * This is a public HTTP endpoint protected by application sessions, rate limits,
 * validation and role checks. For regulated/high-risk production deployments,
 * prefer Firebase Authentication/Cloud Run and a managed database.
 */
const CONFIG = {
  CENTRAL_MASTER_SPREADSHEET_ID: "1zcvrYRj1BtgcCo8Skfyf14RVQOTuoGclldWxUWYy470",
  DEFAULT_DRIVE_FOLDER_ID: "1aUS1Dn09JSBP55C_yKmX4nWRirM_p9wB",
  SESSION_TTL_SECONDS: 21600,
  OTP_TTL_SECONDS: 600,
  PASSWORD_ITERATIONS: 12000,
  MAX_KYC_BYTES: 5 * 1024 * 1024,
  ALLOWED_KYC_TYPES: ["application/pdf", "image/jpeg", "image/png"],
  SOCIETY_SHEETS: [
    "Property Master", "Owner Master", "Ownership History", "Tenant Master",
    "Rate Master", "Invoice_Register", "Fund Inflow Register", "Bill Wise Details",
    "Expense Register", "Expense Category Master", "Bank Account Master",
    "User Master & Role Management", "Activity Request Register", "Notice Master",
    "Gallery Master", "Gallery_Photos", "Preventive Maintenance Master", "Rate Property Mapping",
    "Property Utility Details", "Audit Log", "Financial Year Master", "Account Head Master", "Role_Permission"
  ]
};
const USER_HEADERS = [
  "Society_Code","Login_ID","UserID","Full_Name","Email_ID","Mobile_No","Role",
  "PropertyID","Ownership_ID","OwnerID","Account_Status","Password_Salt","Password_Hash","Profile_Address",
  "Emergency_Contact","KYC_Status","KYC_Documents","Created_At","Created_By",
  "Approved_At","Approved_By","Last_Login","Password_Changed_At","Last_Updated_By","Last_Updated_At"
];

const MASTER_CACHE_MODULES_ = {
  properties: "Property Master",
  owners: "Owner Master",
  ownershipHistory: "Ownership History",
  tenants: "Tenant Master",
  rates: "Rate Master",
  ratePropertyMapping: "Rate Property Mapping",
  expenseCategories: "Expense Category Master",
  bankAccounts: "Bank Account Master",
  financialYears: "Financial Year Master",
  accountHeads: "Account Head Master",
  propertyUtilityDetails: "Property Utility Details"
};
const MASTER_SHEET_SET_ = new Set(Object.keys(MASTER_CACHE_MODULES_).map(k => MASTER_CACHE_MODULES_[k]));
let _EXEC_CTX = { depth: 0, ss: {}, headers: {}, rawValues: {}, displayValues: {}, objects: {}, dataVer: {} };
function enterRequestContext_() {
  if (_EXEC_CTX.depth === 0) {
    _EXEC_CTX = { depth: 1, ss: {}, headers: {}, rawValues: {}, displayValues: {}, objects: {}, dataVer: {} };
  } else {
    _EXEC_CTX.depth++;
  }
}
function exitRequestContext_() {
  if (_EXEC_CTX.depth <= 1) {
    _EXEC_CTX = { depth: 0, ss: {}, headers: {}, rawValues: {}, displayValues: {}, objects: {}, dataVer: {} };
  } else {
    _EXEC_CTX.depth--;
  }
}
function openSsCached_(id) {
  const key = String(id || "");
  if (!key) throw new Error("Spreadsheet ID is missing.");
  if (_EXEC_CTX.depth > 0 && _EXEC_CTX.ss[key]) return _EXEC_CTX.ss[key];
  const ss = SpreadsheetApp.openById(key);
  if (_EXEC_CTX.depth > 0 && ss) _EXEC_CTX.ss[key] = ss;
  return ss;
}
function sheetCacheId_(sh) {
  if (!sh || typeof sh.getName !== "function") return "";
  let pId = "";
  try { pId = (typeof sh.getParent === "function" && sh.getParent()) ? String(sh.getParent().getId() || "") : ""; } catch (e) {}
  return pId + "|" + String(sh.getName() || "");
}
function invalidateExecSheetCache_(sh) {
  if (!sh) return;
  const k = sheetCacheId_(sh);
  if (k) {
    delete _EXEC_CTX.headers[k];
    delete _EXEC_CTX.rawValues[k];
    delete _EXEC_CTX.displayValues[k];
    delete _EXEC_CTX.objects[k];
  }
}
function societyDataVersion_(societyCode) {
  const code = normalizeSociety_(societyCode);
  if (!code) return "0";
  if (_EXEC_CTX.depth > 0 && _EXEC_CTX.dataVer[code]) return _EXEC_CTX.dataVer[code];
  const v = String(CacheService.getScriptCache().get("SOC_DATA_VER_" + sha256_(code)) || "0");
  if (_EXEC_CTX.depth > 0) _EXEC_CTX.dataVer[code] = v;
  return v;
}
function invalidateSocietyDataCaches_(societyCode, options) {
  const code = normalizeSociety_(societyCode);
  if (!code) return;
  const cache = CacheService.getScriptCache();
  const h = sha256_(code);
  const stamp = String(Date.now()) + "_" + Math.floor(Math.random() * 10000);
  cache.put("SOC_DATA_VER_" + h, stamp, 21600);
  cache.put("DASH_VER_" + h, stamp, 21600);
  cache.remove("FUND_BAL_" + h);
  if (_EXEC_CTX.depth > 0) _EXEC_CTX.dataVer[code] = stamp;
  if (options && options.users) cache.remove("USER_NAMES_" + h);
  if (options && options.permissions) cache.remove("ROLE_PERMISSIONS_" + h);
  if (options && options.society) cache.remove("SOC_META_" + h);
}
function cachePutChunked_(cache, key, serialized, ttlSeconds) {
  if (!cache || !key || typeof serialized !== "string") return false;
  const chunkSize = 85000;
  if (serialized.length <= chunkSize) {
    cache.put(key, serialized, ttlSeconds);
    return true;
  }
  const chunks = Math.ceil(serialized.length / chunkSize);
  if (chunks > 4) return false;
  try {
    for (let i = 0; i < chunks; i++) {
      cache.put(key + "_C" + i, serialized.slice(i * chunkSize, (i + 1) * chunkSize), ttlSeconds);
    }
    cache.put(key, "__CHUNKED__:" + chunks, ttlSeconds);
    return true;
  } catch (e) {
    return false;
  }
}
function cacheGetChunked_(cache, key) {
  if (!cache || !key) return null;
  const raw = cache.get(key);
  if (!raw) return null;
  if (raw.indexOf("__CHUNKED__:") !== 0) return raw;
  const count = Number(raw.slice("__CHUNKED__:".length)) || 0;
  if (count < 1 || count > 4) return null;
  const parts = [];
  for (let i = 0; i < count; i++) {
    const part = cache.get(key + "_C" + i);
    if (!part) return null;
    parts.push(part);
  }
  return parts.join("");
}
function cachedMasterSheetObjects_(ss, societyCode, sheetName, bypassCache) {
  const code = normalizeSociety_(societyCode);
  const sh = ss ? ss.getSheetByName(sheetName) : null;
  if (!sh) return [];
  const sk = sheetCacheId_(sh);
  if (!bypassCache && sk && _EXEC_CTX.depth > 0 && _EXEC_CTX.objects[sk]) {
    return _EXEC_CTX.objects[sk];
  }
  if (!bypassCache && code) {
    const cache = CacheService.getScriptCache();
    const ver = societyDataVersion_(code);
    const cacheKey = "MST_" + ver + "_" + sha256_(code + "|" + sheetName);
    const cached = cacheGetChunked_(cache, cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          if (sk && _EXEC_CTX.depth > 0) _EXEC_CTX.objects[sk] = parsed;
          return parsed;
        }
      } catch (e) { cache.remove(cacheKey); }
    }
    const rows = sheetObjects_(sh);
    try { cachePutChunked_(cache, cacheKey, JSON.stringify(rows), 300); } catch (e) {}
    return rows;
  }
  return sheetObjects_(sh);
}

function doGet(e) {
  enterRequestContext_();
  try {
    const p = (e && e.parameter) || {};
    if ((p.action || "ping") === "ping") return json_({status:"success", message:"ABAS SATHI backend online"});
    if (p.action === "verifyReceipt") return verifyReceiptPublic_(p);
    // Protected reads are POST-only so session tokens are not placed in URLs.
    if (p.action === "getSocietyData" || p.action === "getAllData" || p.token) {
      return json_({status:"error",code:"POST_REQUIRED",message:"Protected requests must use POST."});
    }
    return json_({status:"error",message:"Unknown action"});
  } catch (err) { return json_({status:"error",message:safeError_(err)}); }
  finally { exitRequestContext_(); }
}

function doPost(e) {
  enterRequestContext_();
  let requestId = "";
  const backendStartedAt = Date.now();
  let actionName = "unknown";
  try {
    const body = e && e.postData && e.postData.contents ? JSON.parse(e.postData.contents) : {};
    requestId = cleanText_(body.requestId || Utilities.getUuid(),100);
    actionName = String(body.action || 'unknown');
    switch (body.action) {
      case "login": return login_(body);
      case "forgotPasswordRequest": return forgotPasswordRequest_(body);
      case "forgotPasswordVerify": return forgotPasswordVerify_(body);
    }
    if (body.action === "logout") {
      if (body.token) CacheService.getScriptCache().remove("SESSION_" + body.token);
      return json_({status:"success",message:"Signed out"});
    }
    // Last-login metadata is written after the frontend has already opened the
    // authenticated shell. This keeps a non-essential write off the login path.
    if (body.action === "updateLoginActivity") return updateLoginActivity_(body.token);
    const session = requireSession_(body.token);
    switch (body.action) {
      case "getSocietyData": return json_({status:"error",code:"SELECTIVE_READ_REQUIRED",message:"Use getModuleData to load one module at a time."});
      case "getModuleData": return getModuleData_(session, body);
      case "getMyPermissions": return getMyPermissions_(session);
      case "deleteRolePermission": requireAdminActiveMode_(session, body); return deleteRolePermission_(session, body);
      case "getModuleSchema": return getModuleSchema_(session, body);
      case "getDashboardSummary": {
        const vs = resolveViewSession_(session, body);
        if (!rolePermission_(vs, "Dashboard", "Can_View", vs.role) && !(vs.role === "Resident" && rolePermission_(vs, "Resident Portal", "Can_View", "Resident"))) {
          throw new Error("Permission denied by Role_Permission configuration.");
        }
        return getDashboardSummary_(session, body);
      }
      case "getDashboardData": return getDashboardData_(session, body);
      case "getRoleDashboardData": return getRoleDashboardData_(session, body);
      case "getReports": return getReports_(session, body);
      case "getFundBalanceSummary": return getFundBalanceSummary_(session, body);
      case "getYearEndClosingPreview": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Reports", "Can_View", vs.role);
        return getYearEndClosingPreview_(vs, body);
      }
      case "finalizeYearEndClosing": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Reports", "Can_Approve", vs.role);
        return finalizeYearEndClosing_(vs, body);
      }
      case "createReportSnapshot": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Reports", "Can_Create", vs.role);
        return createReportSnapshot_(vs, body);
      }
      case "approveReportSnapshot": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Reports", "Can_Approve", vs.role);
        return approveReportSnapshot_(vs, body);
      }
      case "listReportSnapshots": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Reports", "Can_View", vs.role);
        return listReportSnapshots_(vs, body);
      }
      case "postOpeningBalances": {
        const vs = resolveViewSession_(session, body);
        requireRole_(vs, ["Admin"]);
        requirePermission_(vs, "Financial Transactions", "Can_Create", vs.role);
        return postOpeningBalances_(vs, body);
      }
      case "listAccountingVouchers": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Financial Transactions", "Can_View", vs.role);
        return listAccountingVouchers_(vs, body);
      }
      case "createAccountingVoucher": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Financial Transactions", "Can_Create", vs.role);
        return createAccountingVoucher_(vs, body);
      }
      case "approveAccountingVoucher": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Financial Transactions", "Can_Approve", vs.role);
        return approveAccountingVoucher_(vs, body);
      }
      case "postAccountingVoucher": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Financial Transactions", "Can_Edit", vs.role);
        return postAccountingVoucher_(vs, body);
      }
      case "cancelAccountingVoucher": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Financial Transactions", "Can_Delete", vs.role);
        return cancelAccountingVoucher_(vs, body);
      }
      case "getAccountingBook": {
        const vs = resolveViewSession_(session, body);
        requirePermission_(vs, "Financial Transactions", "Can_View", vs.role);
        return getAccountingBook_(vs, body);
      }
      case "listPrivateFiles": return listPrivateFiles_(session, body);
      case "configureAutomatedBackup": requireAdminActiveMode_(session, body); return configureAutomatedBackup_(session, body);
      case "restoreSocietyBackup": requireAdminActiveMode_(session, body); return restoreSocietyBackup_(session, body);
      case "listSocietyBackups": requireAdminActiveMode_(session, body); return listSocietyBackups_(session, body);
      case "listRecoveryOperations": requireAdminActiveMode_(session, body); return listRecoveryOperations_(session, body);
      case "getMyProfile": {
        const rawProfile = publicUser_(getUserRow_(session));
        if (rawProfile.Mapping_Conflict && session.role !== "Resident") {
          rawProfile.PropertyID = "";
          rawProfile.Ownership_ID = "";
          rawProfile.OwnerID = "";
          rawProfile.Mapping_Cleared = true;
        }
        return json_({status:"success",profile:rawProfile,society:liveSocietyPublic_(session)});
      }
      case "updateSocietySettings": requireAdminActiveMode_(session, body); return updateSocietySettings_(session,body);
      case "adminCreateUser": requireAdminActiveMode_(session, body); return adminCreateUser_(session,body);
      case "adminListUsers": requireAdminActiveMode_(session, body); return adminListUsers_(session);
      case "adminUpdateUser": requireAdminActiveMode_(session, body); return adminUpdateUser_(session,body);
      case "adminSetUserStatus": requireAdminActiveMode_(session, body); return adminSetUserStatus_(session,body);
      case "adminApproveUser": requireAdminActiveMode_(session, body); return adminApproveUser_(session,body);
      case "adminRejectUser": requireAdminActiveMode_(session, body); return adminRejectUser_(session,body);
      case "adminSetKycStatus": requireAdminActiveMode_(session, body); return adminSetKycStatus_(session,body);
      case "updateMyProfile": return updateMyProfile_(session,body);
      case "uploadKycDocument": return uploadKycDocument_(session,body);
      case "submitPayment": return submitPayment_(session,body);
      case "confirmPayment": return confirmPayment_(session,body);
      case "rejectPayment": return rejectPayment_(session,body);
      case "allocatePayment": return allocatePayment_(session,body);
      case "recordConfirmedPayment": return recordConfirmedPayment_(session,body);
      case "reconcileAdvanceBalances": return reconcileAdvanceBalances_(session,body);
      case "generateInvoice": return generateInvoice_(session,body);
      case "generateInvoicesBatch": return generateInvoicesBatch_(session,body);
      case "getElectricityPreviousReadings": return getElectricityPreviousReadings_(session,body);
      case "cancelInvoice": return cancelInvoice_(session,body);
      case "createExpense": return createExpense_(session,body);
      case "updateExpense": return updateExpense_(session,body);
      case "approveExpense": return approveExpense_(session,body);
      case "markExpensePaid": return markExpensePaid_(session,body);
      case "cancelExpense": return cancelExpense_(session,body);
      case "createRecord": return createRecord_(session,body);
      case "updateRecord": return updateRecord_(session,body);
      case "cancelRecord": return cancelRecord_(session,body);
      case "uploadPrivateFile": return uploadPrivateFile_(session,body);
      case "getPrivateFile": return getPrivateFile_(session,body);
      case "createSocietyBackup": requireAdminActiveMode_(session, body); return createSocietyBackup_(session,body);
      case "translateNotice": return translateNotice_(session,body);
      default: return json_({status:"error",code:"UNSUPPORTED_ACTION",requestId,message:"Unsupported action"});
    }
  } catch (err) { return json_({status:"error",code:errorCode_(err),requestId,message:safeError_(err)}); }
  finally {
    exitRequestContext_();
    try { console.log('ABAS_SATHI_BACKEND_TIMING ' + JSON.stringify({action:actionName,elapsedMs:Date.now()-backendStartedAt})); } catch (logError) {}
  }
}


// -----------------------------------------------------------------------------
// Version 6.0.3 read API: selective, paginated and server-authorized; request timing is logged.
// Financial writes are intentionally NOT routed through generic CRUD.
// They require dedicated locked/idempotent transaction handlers.
// -----------------------------------------------------------------------------
const MODULE_SHEETS = {
  properties: "Property Master", owners: "Owner Master", ownershipHistory: "Ownership History", rolePermissions: "Role_Permission",
  tenants: "Tenant Master", rates: "Rate Master", invoices: "Invoice_Register",
  receipts: "Fund Inflow Register", billWiseDetails: "Bill Wise Details",
  expenses: "Expense Register", expenseCategories: "Expense Category Master",
  bankAccounts: "Bank Account Master", activityRequests: "Activity Request Register",
  notices: "Notice Master", gallery: "Gallery Master", galleryPhotos: "Gallery_Photos",
  preventiveMaintenance: "Preventive Maintenance Master",
  propertyUtilityDetails: "Property Utility Details", financialYears: "Financial Year Master",
  ratePropertyMapping: "Rate Property Mapping", accountHeads: "Account Head Master", auditLogs: "Audit Log"
};

function getModuleData_(session, body) {
  enterRequestContext_();
  try {
    const key = String(body.module || "");
    const sheetName = MODULE_SHEETS[key];
    if (!sheetName) throw new Error("Unknown or unsupported module.");
    const viewSession = resolveViewSession_(session, body);
    authorizeModuleRead_(viewSession, key, viewSession.role);
    const page = Math.max(1, Math.floor(Number(body.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.floor(Number(body.limit) || 50)));
    const bypassCache = Boolean(body && body.refresh);
    const ss = openSsCached_(session.databaseId);
    if (key === "rolePermissions") {
      const all = rolePermissionRows_(session, bypassCache), start = (page - 1) * limit, total = all.length;
      return json_({status:"success",module:key,data:all.slice(start,start+limit),pagination:{page,limit,total,totalPages:Math.ceil(total/limit)}});
    }
    const sheet = ss.getSheetByName(sheetName) || (key==="invoices"?ss.getSheetByName("Invoice Register"):key==="galleryPhotos"?ss.getSheetByName("Gallery Photos"):null);
    if(!sheet){if(key==="galleryPhotos")return json_({status:"success",module:key,data:[],pagination:{page,limit,total:0,totalPages:0}});throw new Error("Required sheet is missing: "+sheetName);}
    if (key === "receipts" || key === "billWiseDetails") {
      if (sheet.getLastRow() < 1) {
        throw new Error("Header row is missing in sheet: " + sheetName);
      }
      const sheetHeads = headerMap_(sheet);
      if (!sheetHeads.length) {
        throw new Error("Header row is missing in sheet: " + sheetName);
      }
      const requiredCols = key === "receipts"
        ? ["Transaction_ID", "Receipt_Number", "Received_Amount"]
        : ["Allocation_ID", "Transaction_ID", "Allocated_Amount"];
      const missingCols = requiredCols.filter(col => headerColumnIndex_(sheetHeads, col) < 0);
      if (missingCols.length) {
        throw new Error("Required column(s) missing in " + sheetName + ": " + missingCols.join(", "));
      }
    }
    if(viewSession.role==="Resident"){
      if(body.propertyId!=null&&String(body.propertyId).trim()!=="") assertPropertyAccess_(viewSession,body.propertyId);
      if(body.ownershipId!=null&&String(body.ownershipId).trim()!==""&&String(body.ownershipId).trim().toUpperCase()!==String(viewSession.ownershipId||"").trim().toUpperCase()){
        throw new Error("You may access records only for your assigned Ownership_ID.");
      }
      if(body.ownerId!=null&&String(body.ownerId).trim()!==""&&String(viewSession.ownerId||"").trim()!==""&&String(body.ownerId).trim().toUpperCase()!==String(viewSession.ownerId||"").trim().toUpperCase()){
        throw new Error("You may access records only for your assigned OwnerID.");
      }
    }
    const flt = (body.filters && typeof body.filters === "object") ? body.filters : {};
    const targetMonth = (body.month ?? flt.month) != null && (body.month ?? flt.month) !== "" ? Math.floor(Number(body.month ?? flt.month)) : 0;
    const fyId = (body.fyId ?? flt.fyId) != null ? String(body.fyId ?? flt.fyId).trim() : "";
    const search = String(body.search ?? flt.search ?? "").trim().toLowerCase();
    const paymentModeFilter = String(body.paymentMode ?? flt.paymentMode ?? "").trim();
    const receiptNumberFilter = String(body.receiptNumber ?? flt.receiptNumber ?? "").trim().toLowerCase();
    const sortDesc = String(body.sort || "").trim().toLowerCase() === "desc";
    const allowBankDetails = ["Admin", "Accountant"].includes(viewSession.role);
    const hasFilters=Boolean(search||body.status||body.propertyId||body.ownerId||body.fromDate||body.toDate||fyId||paymentModeFilter||receiptNumberFilter||(targetMonth>=1&&targetMonth<=12));
    if(viewSession.role!=="Resident"&&!hasFilters&&!MASTER_CACHE_MODULES_[key]){
      const last=sheet.getLastRow(),total=Math.max(0,last-1);
      let data=[];
      if(total>0){
        if(sortDesc){
          const endRow = Math.max(1, last - (page - 1) * limit);
          if(endRow >= 2){
            const startRow = Math.max(2, endRow - limit + 1);
            data = sheetObjectsRange_(sheet, startRow, endRow - startRow + 1).reverse();
          }
        } else {
          const start=(page-1)*limit+2;
          if(start<=last) data=sheetObjectsRange_(sheet,start,Math.min(limit,last-start+1));
        }
      }
      if (key === "receipts") data = enrichReceiptCreatorNames_(ss, session.societyCode, data, allowBankDetails);
      if (key === "invoices") data = enrichInvoiceUserNames_(ss, session.societyCode, data);
      if (key === "billWiseDetails") data = enrichBillAllocationInvoiceMeta_(ss, data);
      if (key === "receipts" || key === "billWiseDetails") {
        console.info("ABAS_PAYMENT_HISTORY_DIAG", JSON.stringify({ endpoint: "getModuleData", path: "fast_unfiltered", module: key, role: viewSession.role, rawRows: total, returnedRows: data.length, total: total }));
      }
      return json_({status:"success",module:key,data,pagination:{page,limit,total,totalPages:Math.ceil(total/limit)}});
    }

    const statusField = {properties:"Property_Status",rates:"Status",invoices:"Invoice_Status",receipts:"Receipt_Status",expenses:"Expense_Status",activityRequests:"Request_Status",notices:"Notice_Status",preventiveMaintenance:"Maintenance_Status",tenants:"Status",gallery:"Status",bankAccounts:"Status",expenseCategories:"Status",propertyUtilityDetails:"Status",financialYears:"FY_Status",ratePropertyMapping:"Status"}[key] || "Status";
    const dateField = {invoices:"Billing_Date",receipts:"Date_Of_Received",expenses:"Payment_Date",billWiseDetails:"Allocation_Date",activityRequests:"Request_Date",notices:"Publish_Date",preventiveMaintenance:"Next_Service_Date",auditLogs:"Action_DateTime",gallery:"Event_Date",rates:"Effective_From",ownershipHistory:"Ownership_Start_Date",ratePropertyMapping:"Effective_From",propertyUtilityDetails:"Effective_From",financialYears:"Start_Date"}[key] || "Created_At";
    let effectiveFrom = body.fromDate ? fundDateKey_(body.fromDate) : "";
    let effectiveTo = body.toDate ? fundDateKey_(body.toDate) : "";
    if (fyId && key !== "financialYears") {
      const fyRows = cachedMasterSheetObjects_(ss, session.societyCode, "Financial Year Master", false);
      const fyRow = fyRows.find(x => String(x.FY_ID || "").trim() === fyId);
      if (fyRow) {
        const fyStart = fundDateKey_(fyRow.Start_Date);
        const fyEnd = fundDateKey_(fyRow.End_Date);
        if (fyStart && (!effectiveFrom || fyStart > effectiveFrom)) effectiveFrom = fyStart;
        if (fyEnd && (!effectiveTo || fyEnd < effectiveTo)) effectiveTo = fyEnd;
      }
    }

    // Fast path for non-resident filtered queries on large raw sheets: filter raw 2D cells first and build objects only for the paginated slice.
    if (viewSession.role !== "Resident" && !MASTER_CACHE_MODULES_[key]) {
      const raw = rawSheetValues_(sheet);
      if (raw.length < 2) {
        return json_({status:"success",module:key,data:[],pagination:{page,limit,total:0,totalPages:0}});
      }
      const heads = raw[0].map(h => String(h).trim());
      const colOf = (aliases) => {
        for (let i = 0; i < aliases.length; i++) {
          const idx = headerColumnIndex_(heads, aliases[i]);
          if (idx >= 0) return idx;
        }
        return -1;
      };
      const statusCols = key === "billWiseDetails"
        ? [colOf(["Allocation_Status", "Allocation Status"]), colOf(["Status"])].filter(c => c >= 0)
        : [colOf([statusField, "Status"])].filter(c => c >= 0);
      const propCol = colOf(["PropertyID","Property_ID","Property ID"]);
      const ownerCol = colOf(["OwnerID","Owner_ID","Owner ID"]);
      const modeCol = colOf(["Received_Mode","Payment_Mode","Mode"]);
      const receiptNoCol = colOf(["Receipt_Number","Receipt_No","ReceiptNo"]);
      const dateCol = key === "receipts"
        ? colOf([dateField, "Date_of_Received", "Date_Of_Receipt", "Receipt_Date", "Received_Date"])
        : key === "billWiseDetails"
        ? colOf([dateField, "AllocationDate", "Allocated_Date"])
        : colOf([dateField]);
      const createdCol = colOf(["Created_At", "Created At"]);
      const needDateCheck = Boolean(effectiveFrom || effectiveTo || (targetMonth >= 1 && targetMonth <= 12));
      const wantStatus = (body.status != null && body.status !== "") ? String(body.status) : null;
      const wantProp = (body.propertyId != null && body.propertyId !== "") ? String(body.propertyId) : null;
      const wantOwner = (body.ownerId != null && body.ownerId !== "") ? String(body.ownerId) : null;
      const matchedRowIndices = [];
      for (let rIdx = 1; rIdx < raw.length; rIdx++) {
        const r = raw[rIdx];
        let hasAny = false;
        for (let c = 0; c < r.length; c++) { if (r[c] !== "" && r[c] !== null) { hasAny = true; break; } }
        if (!hasAny) continue;
        if (wantStatus !== null) {
          let stVal = "";
          for (let i = 0; i < statusCols.length; i++) {
            const v = r[statusCols[i]];
            if (v !== "" && v !== undefined && v !== null) { stVal = v; break; }
          }
          if (String(stVal || "") !== wantStatus) continue;
        }
        if (wantProp !== null) {
          const pVal = propCol >= 0 ? r[propCol] : "";
          if (String(pVal || "") !== wantProp) continue;
        }
        if (wantOwner !== null) {
          const oVal = ownerCol >= 0 ? r[ownerCol] : "";
          if (String(oVal || "") !== wantOwner) continue;
        }
        if (paymentModeFilter && paymentModeFilter !== "All" && modeCol >= 0) {
          if (String(r[modeCol] || "").trim().toLowerCase() !== paymentModeFilter.toLowerCase()) continue;
        }
        if (receiptNumberFilter && receiptNoCol >= 0) {
          if (String(r[receiptNoCol] || "").trim().toLowerCase().indexOf(receiptNumberFilter) < 0) continue;
        }
        if (needDateCheck) {
          const rawDate = (key === "billWiseDetails" || key === "receipts")
            ? ((dateCol >= 0 && r[dateCol] !== "" && r[dateCol] !== null && r[dateCol] !== undefined) ? r[dateCol] : (createdCol >= 0 ? r[createdCol] : ""))
            : (dateCol >= 0 ? r[dateCol] : "");
          const dk = fundDateKey_(rawDate);
          if (effectiveFrom && (!dk || dk < effectiveFrom)) continue;
          if (effectiveTo && (!dk || dk > effectiveTo)) continue;
          if (targetMonth >= 1 && targetMonth <= 12 && (!dk || dk.length < 7 || Number(dk.slice(5, 7)) !== targetMonth)) continue;
        }
        if (search) {
          let hit = false;
          for (let c = 0; c < heads.length; c++) {
            if (!heads[c]) continue;
            const cell = r[c];
            if (cell === "" || cell === null || cell === undefined) continue;
            const str = cell instanceof Date ? cell.toISOString() : String(cell);
            if (str.toLowerCase().indexOf(search) >= 0) { hit = true; break; }
          }
          if (!hit) continue;
        }
        matchedRowIndices.push(rIdx);
      }
      if (sortDesc) matchedRowIndices.reverse();
      const total = matchedRowIndices.length;
      const start = (page - 1) * limit;
      const sliceIndices = matchedRowIndices.slice(start, start + limit);
      let pageRows = sliceIndices.map(rIdx => {
        const o = objectFromRow_(heads, raw[rIdx]);
        o.__row = rIdx + 1;
        return o;
      });
      if (key === "receipts") pageRows = enrichReceiptCreatorNames_(ss, session.societyCode, pageRows, allowBankDetails);
      if (key === "invoices") pageRows = enrichInvoiceUserNames_(ss, session.societyCode, pageRows);
      if (key === "billWiseDetails") pageRows = enrichBillAllocationInvoiceMeta_(ss, pageRows);
      if (key === "receipts" || key === "billWiseDetails") {
        console.info("ABAS_PAYMENT_HISTORY_DIAG", JSON.stringify({ endpoint: "getModuleData", path: "fast_filtered", module: key, role: viewSession.role, rawRows: Math.max(0, raw.length - 1), returnedRows: pageRows.length, total: total }));
      }
      return json_({status:"success",module:key,data:pageRows,pagination:{page,limit,total,totalPages:Math.ceil(total/limit)}});
    }

    let records = viewSession.role==="Resident"
      ? residentModuleRecords_(viewSession,key,ss,sheet)
      : cachedMasterSheetObjects_(ss, session.societyCode, sheet.getName(), bypassCache);
    if (viewSession.role === "Resident" && key === "invoices" && Boolean(body && body.includeAllFinancialYears)) {
      const propId = String(viewSession.propertyId || "").trim();
      const ownId = String(viewSession.ownershipId || "").trim();
      const billSh = ss.getSheetByName("Bill Wise Details");
      if (propId && ownId && billSh) {
        const norm = v => String(v == null ? "" : v).trim().toUpperCase();
        const ownerIds = String(viewSession.ownerId || "").trim() ? [String(viewSession.ownerId || "").trim()] : [];
        const scopedAllocs = residentScopedBillAllocations_(ss, propId, [ownId], sheetObjects_(billSh), ownerIds);
        const allocInvIds = new Set(scopedAllocs.map(a => norm(rowField_(a, ["InvoiceID", "Invoice_ID"]))).filter(Boolean));
        const allocInvNums = new Set(scopedAllocs.map(a => norm(rowField_(a, ["Invoice_Number", "Invoice_No"]))).filter(Boolean));
        const seenInvKeys = new Set(records.map(r => norm(rowField_(r, ["InvoiceID", "Invoice_ID"])) || norm(rowField_(r, ["Invoice_Number", "Invoice_No"]))).filter(Boolean));
        const invPropCol = headerColumnIndex_(headerMap_(sheet), "PropertyID");
        const candidateInvoices = invPropCol >= 0
          ? findRowsByHeaderValue_(sheet, "PropertyID", propId)
          : sheetObjects_(sheet).filter(inv => norm(rowField_(inv, ["PropertyID", "Property_ID", "Property ID"])) === norm(propId));
        candidateInvoices.forEach(inv => {
          const iid = norm(rowField_(inv, ["InvoiceID", "Invoice_ID"]));
          const inum = norm(rowField_(inv, ["Invoice_Number", "Invoice_No"]));
          const keyToken = iid || inum;
          if (!keyToken || seenInvKeys.has(keyToken)) return;
          if ((iid && allocInvIds.has(iid)) || (inum && allocInvNums.has(inum))) {
            seenInvKeys.add(keyToken);
            records.push(inv);
          }
        });
      }
    }
    if (viewSession.role === "Resident" && ["invoices", "receipts", "billWiseDetails"].includes(key) && !(key === "invoices" && Boolean(body && body.includeAllFinancialYears))) {
      const activeFy = resolveActiveFinancialYear_(ss, session.societyCode, null, bypassCache);
      if (key === "billWiseDetails") {
        const resInvSheet = ss.getSheetByName("Invoice_Register") || ss.getSheetByName("Invoice Register");
        const resRecSheet = ss.getSheetByName("Fund Inflow Register");
        const allResInvoices = resInvSheet ? residentModuleRecords_(viewSession, "invoices", ss, resInvSheet) : [];
        const allResReceipts = resRecSheet ? residentModuleRecords_(viewSession, "receipts", ss, resRecSheet) : [];
        const activeResInvoices = filterResidentRecordsByActiveFy_("invoices", allResInvoices, activeFy);
        const activeResReceipts = filterResidentRecordsByActiveFy_("receipts", allResReceipts, activeFy);
        records = filterResidentRecordsByActiveFy_("billWiseDetails", records, activeFy, activeResInvoices, activeResReceipts);
      } else {
        records = filterResidentRecordsByActiveFy_(key, records, activeFy);
      }
    }
    const preFilterCount = records.length;
    if (search) records = records.filter(row => Object.keys(row).some(k => String(row[k] == null ? "" : row[k]).toLowerCase().includes(search)));
    if (body.status != null && body.status !== "") records = records.filter(r => String((key === "billWiseDetails" ? rowField_(r, ["Allocation_Status", "Status"]) : rowField_(r, [statusField, "Status"])) || "") === String(body.status));
    if (body.propertyId != null && String(body.propertyId).trim() !== "") records = records.filter(r => String(rowField_(r,["PropertyID","Property_ID","Property ID"]) || "").trim().toUpperCase() === String(body.propertyId).trim().toUpperCase());
    if (body.ownerId != null && String(body.ownerId).trim() !== "") records = records.filter(r => String(rowField_(r,["OwnerID","Owner_ID","Owner ID"]) || "").trim().toUpperCase() === String(body.ownerId).trim().toUpperCase());
    if (paymentModeFilter && paymentModeFilter !== "All") records = records.filter(r => String(rowField_(r,["Received_Mode","Payment_Mode","Mode"]) || "").trim().toLowerCase() === paymentModeFilter.toLowerCase());
    if (receiptNumberFilter) records = records.filter(r => String(rowField_(r,["Receipt_Number","Receipt_No","ReceiptNo"]) || "").trim().toLowerCase().includes(receiptNumberFilter));
    const dateOfRecord_ = r => residentFinancialRecordDateKey_(key, r) || (key === "billWiseDetails" || key === "receipts"
      ? rowField_(r, [dateField, "Date_of_Received", "Date_Of_Receipt", "Receipt_Date", "Received_Date", "AllocationDate", "Allocated_Date", "Created_At"])
      : rowField_(r, [dateField]));
    if (effectiveFrom) records = records.filter(r => { const k = fundDateKey_(dateOfRecord_(r)); return k && k >= effectiveFrom; });
    if (effectiveTo) records = records.filter(r => { const k = fundDateKey_(dateOfRecord_(r)); return k && k <= effectiveTo; });
    if (targetMonth >= 1 && targetMonth <= 12) records = records.filter(r => { const k = fundDateKey_(dateOfRecord_(r)); return k && k.length >= 7 && Number(k.slice(5, 7)) === targetMonth; });
    if (sortDesc) {
      records = records
        .map((r, idx) => ({ r, idx, dk: fundDateKey_(dateOfRecord_(r)) || "" }))
        .sort((a, b) => {
          const cmp = b.dk.localeCompare(a.dk);
          if (cmp !== 0) return cmp;
          return b.idx - a.idx;
        })
        .map(item => item.r);
    }
    const total = records.length;
    const start = (page - 1) * limit;
    let pageRows = records.slice(start,start+limit);
    if (key === "receipts") pageRows = enrichReceiptCreatorNames_(ss, session.societyCode, pageRows, allowBankDetails);
    if (key === "invoices") pageRows = enrichInvoiceUserNames_(ss, session.societyCode, pageRows);
    if (key === "billWiseDetails") pageRows = enrichBillAllocationInvoiceMeta_(ss, pageRows);
    if (key === "receipts" || key === "billWiseDetails") {
      console.info("ABAS_PAYMENT_HISTORY_DIAG", JSON.stringify({
        endpoint: "getModuleData",
        path: viewSession.role === "Resident" ? "resident_scoped" : "master_cached",
        module: key,
        role: viewSession.role,
        sheetRows: Math.max(0, sheet.getLastRow() - 1),
        scopedPreFilterCount: preFilterCount,
        postFilterCount: total,
        returnedRows: pageRows.length,
        propertyId: viewSession.role === "Resident" ? String(viewSession.propertyId || "") : "",
        ownershipId: viewSession.role === "Resident" ? String(viewSession.ownershipId || "") : "",
        ownerId: viewSession.role === "Resident" ? String(viewSession.ownerId || "") : ""
      }));
    }
    return json_({status:"success",module:key,data:pageRows,pagination:{page,limit,total,totalPages:Math.ceil(total/limit)}});
  } finally {
    exitRequestContext_();
  }
}


function getModuleSchema_(session, body) {
  const viewSession=resolveViewSession_(session,body);
  const key=String(body.module||""), cfg=CRUD_MODULES[key], sheetName=MODULE_SHEETS[key];
  if(!cfg||!sheetName) throw new Error("Module does not support generic maintenance.");
  const roles=cfg.roles||[];
  if(roles.indexOf(viewSession.role)<0) throw new Error("Permission denied.");
  if(key==="rolePermissions")requireRole_(viewSession,["Admin"]);else requirePermission_(viewSession,PERMISSION_MODULE_MAP_[key]||key,"Can_View",viewSession.role);
  const sh=societySheet_(session,cfg.sheet).sh;
  if(key==="owners")ensureHeaders_(sh,["Owner_Status"]);
  const headers=headerMap_(sh);
  const hidden=["Created_By","Created_At","Updated_At","Approved_By","Approved_At","Cancelled_By","Cancelled_At","Password_Salt","Password_Hash","Society_Code","Owner_Status","Ownership_Status","Ownership_End_Date"];
  return json_({status:"success",module:key,idField:cfg.id,fields:headers.filter(h=>h&&!hidden.includes(h)&&h.indexOf("__")!==0),readOnlyFields:[cfg.id,"Created_By","Created_At","Updated_By","Updated_At"]});
}


function journalSheet_(ss){
  return ensureInternalSheet_(ss,"_Journal Ledger",["Journal_ID","Journal_Date","Source_Type","Source_ID","Account_Code","Account_Name","Account_Type","Debit","Credit","PropertyID","Ownership_ID","Narration","Posted_By","Posted_At","Status"]);
}
function voucherRegisterSheet_(ss){
  return ensureInternalSheet_(ss,"_Voucher Register",["Voucher_ID","Voucher_No","Voucher_Type","Voucher_Date","FY_ID","Narration","Total_Debit","Total_Credit","Voucher_Status","Reference_ID","Created_By","Created_At","Approved_By","Approved_At","Posted_By","Posted_At","Cancelled_By","Cancelled_At","Cancellation_Reason"]);
}
function journalDetailsSheet_(ss){
  return ensureInternalSheet_(ss,"_Journal Details",["Entry_ID","Voucher_ID","Voucher_No","Entry_Date","FY_ID","Account_ID","Account_Code","Account_Name","Account_Type","Debit_Amount","Credit_Amount","PropertyID","Ownership_ID","InvoiceID","Transaction_ID","Expense_ID","Narration","Entry_Status","Created_By","Created_At"]);
}
function resolveAccountingFY_(ss,dateValue,providedId){
  const sh=ss.getSheetByName("Financial Year Master");if(!sh)throw new Error("Financial Year Master is required for accounting voucher posting.");
  const date=String(dateValue||"").slice(0,10),rows=sheetObjects_(sh);
  const fy=rows.find(x=>(!providedId||String(x.FY_ID)===String(providedId))&&String(x.Start_Date||"").slice(0,10)<=date&&String(x.End_Date||"").slice(0,10)>=date);
  if(!fy)throw new Error("Voucher date does not belong to the selected/available Financial Year.");
  const status=String(fy.FY_Status||"Active").toLowerCase();if(["closed","finalized","locked","inactive"].includes(status))throw new Error("This Financial Year is closed for posting.");
  return String(fy.FY_ID||"");
}
function accountById_(ss,id){
  const sh=ss.getSheetByName("Account Head Master");
  if(!sh)throw new Error("Account Head Master sheet is required before posting vouchers.");
  const row=sheetObjects_(sh).find(x=>String(x.Account_ID)===String(id)&&String(x.Status||"Active")==="Active");
  if(!row)throw new Error("An active Account Head must be selected for every journal line.");
  return row;
}
function nextVoucherNo_(ss,type,date){
  const sh=voucherRegisterSheet_(ss),year=String(date||new Date()).slice(0,4)||String(new Date().getFullYear());
  const prefix=String(type||"JV").toUpperCase()+"-"+year+"-";
  const count=sheetObjects_(sh).filter(x=>String(x.Voucher_No||"").indexOf(prefix)===0).length+1;
  return prefix+String(count).padStart(6,"0");
}
function postJournalEntry_(ss, sourceType, sourceId, journalDate, entries, session){
  const sh=journalSheet_(ss),existing=sheetObjects_(sh).filter(x=>String(x.Source_Type)===String(sourceType)&&String(x.Source_ID)===String(sourceId)&&String(x.Status)==="Posted");
  if(existing.length)return existing;
  const clean=(entries||[]).filter(x=>Number(x.debit||0)>0||Number(x.credit||0)>0);
  if(clean.length<2)throw new Error("A journal must contain at least two non-zero lines.");
  const totalDebit=clean.reduce((a,x)=>a+Number(x.debit||0),0),totalCredit=clean.reduce((a,x)=>a+Number(x.credit||0),0);
  if(!isFinite(totalDebit)||!isFinite(totalCredit)||Math.abs(totalDebit-totalCredit)>0.009)throw new Error("Journal entry is not balanced.");
  clean.forEach(x=>{const d=Number(x.debit||0),c=Number(x.credit||0);if(d<0||c<0||(d>0&&c>0)||!isFinite(d)||!isFinite(c))throw new Error("Each journal line must have either a positive debit or a positive credit.");});
  const now=new Date();
  const rows=clean.map(x=>({Journal_ID:"JRN-"+randomHex_(8),Journal_Date:journalDate||now,Source_Type:sourceType,Source_ID:sourceId,Account_Code:x.accountCode||"",Account_Name:x.accountName,Account_Type:x.accountType,Debit:Number(x.debit||0),Credit:Number(x.credit||0),PropertyID:x.propertyId||"",Ownership_ID:x.ownershipId||"",Narration:x.narration||"",Posted_By:session.userId,Posted_At:now,Status:"Posted"}));
  appendBatchByHeaders_(sh,rows);
  const vr=voucherRegisterSheet_(ss),jd=journalDetailsSheet_(ss),typeMap={Receipt:"RV",Expense:"PV",Contra:"CV",Invoice:"JV","Opening Balance":"JV","Invoice Reversal":"JV",RV:"RV",PV:"PV",JV:"JV",CV:"CV"};
  const existingVrRows=sheetObjects_(vr);
  const existingVoucher=existingVrRows.find(x=>String(x.Voucher_ID)===String(sourceId));
  const voucherType=typeMap[String(sourceType)]||"JV",voucherId=existingVoucher?String(sourceId):"VCH-"+String(sourceId);
  let voucherNo="";
  if(existingVoucher){
    voucherNo=String(existingVoucher.Voucher_No);
    const vf=rowById_(vr,"Voucher_ID",voucherId);if(vf)updateByHeaders_(vr,vf.row,{Voucher_Status:"Posted",Posted_By:session.userId,Posted_At:now},["Voucher_ID","Voucher_No"]);
    sheetObjects_(jd).filter(x=>String(x.Voucher_ID)===voucherId).forEach(x=>{const ef=rowById_(jd,"Entry_ID",x.Entry_ID);if(ef)updateByHeaders_(jd,ef.row,{Entry_Status:"Posted"},["Entry_ID","Voucher_ID"]);});
  } else {
    const year=String(journalDate||now).slice(0,4)||String(now.getFullYear());
    const prefix=String(voucherType||"JV").toUpperCase()+"-"+year+"-";
    const count=existingVrRows.filter(x=>String(x.Voucher_No||"").indexOf(prefix)===0).length+1;
    voucherNo=prefix+String(count).padStart(6,"0");
    appendByHeaders_(vr,{Voucher_ID:voucherId,Voucher_No:voucherNo,Voucher_Type:voucherType,Voucher_Date:journalDate||now,FY_ID:"",Narration:String(clean[0].narration||sourceType),Total_Debit:totalDebit,Total_Credit:totalCredit,Voucher_Status:"Posted",Reference_ID:String(sourceId),Created_By:session.userId,Created_At:now,Approved_By:session.userId,Approved_At:now,Posted_By:session.userId,Posted_At:now});
    const jdRows=clean.map((x,i)=>({Entry_ID:rows[i].Journal_ID,Voucher_ID:voucherId,Voucher_No:voucherNo,Entry_Date:journalDate||now,FY_ID:"",Account_ID:x.accountId||"",Account_Code:x.accountCode||"",Account_Name:x.accountName,Account_Type:x.accountType,Debit_Amount:Number(x.debit||0),Credit_Amount:Number(x.credit||0),PropertyID:x.propertyId||"",Ownership_ID:x.ownershipId||"",InvoiceID:x.invoiceId||"",Transaction_ID:x.transactionId||"",Expense_ID:x.expenseId||"",Narration:x.narration||"",Entry_Status:"Posted",Created_By:session.userId,Created_At:now}));
    appendBatchByHeaders_(jd,jdRows);
  }
  return rows;
}
function postJournalEntriesBatch_(ss, jobs, session) {
  if (!Array.isArray(jobs) || !jobs.length) return;
  const sh = journalSheet_(ss), vr = voucherRegisterSheet_(ss), jd = journalDetailsSheet_(ss);
  const existingJournals = sheetObjects_(sh);
  const existingPosted = new Set(existingJournals.filter(x => String(x.Status) === "Posted").map(x => String(x.Source_Type) + "|" + String(x.Source_ID)));
  const existingVrRows = sheetObjects_(vr);
  const existingVoucherIds = new Set(existingVrRows.map(x => String(x.Voucher_ID)));
  const typeMap = {Receipt:"RV",Expense:"PV",Contra:"CV",Invoice:"JV","Opening Balance":"JV","Invoice Reversal":"JV",RV:"RV",PV:"PV",JV:"JV",CV:"CV"};
  const vCountByPrefix = {};
  existingVrRows.forEach(x => {
    const vn = String(x.Voucher_No || "");
    const m = /^([A-Z]+-\d{4}-)/.exec(vn);
    if (m) vCountByPrefix[m[1]] = (vCountByPrefix[m[1]] || 0) + 1;
  });
  const now = new Date();
  const journalRowsToWrite = [], voucherRowsToWrite = [], jdRowsToWrite = [];
  jobs.forEach(job => {
    const sourceType = job.sourceType, sourceId = job.sourceId, journalDate = job.journalDate || now;
    if (existingPosted.has(String(sourceType) + "|" + String(sourceId))) return;
    const clean = (job.entries || []).filter(x => Number(x.debit || 0) > 0 || Number(x.credit || 0) > 0);
    if (clean.length < 2) return;
    const totalDebit = clean.reduce((a, x) => a + Number(x.debit || 0), 0), totalCredit = clean.reduce((a, x) => a + Number(x.credit || 0), 0);
    if (!isFinite(totalDebit) || !isFinite(totalCredit) || Math.abs(totalDebit - totalCredit) > 0.009) throw new Error("Journal entry is not balanced.");
    const lines = clean.map(x => ({
      Journal_ID: "JRN-" + randomHex_(8),
      Journal_Date: journalDate,
      Source_Type: sourceType,
      Source_ID: sourceId,
      Account_Code: x.accountCode || "",
      Account_Name: x.accountName,
      Account_Type: x.accountType,
      Debit: Number(x.debit || 0),
      Credit: Number(x.credit || 0),
      PropertyID: x.propertyId || "",
      Ownership_ID: x.ownershipId || "",
      Narration: x.narration || "",
      Posted_By: session.userId,
      Posted_At: now,
      Status: "Posted"
    }));
    lines.forEach(l => journalRowsToWrite.push(l));
    const voucherType = typeMap[String(sourceType)] || "JV";
    const voucherId = existingVoucherIds.has(String(sourceId)) ? String(sourceId) : "VCH-" + String(sourceId);
    const year = String(journalDate).slice(0, 4) || String(now.getFullYear());
    const prefix = String(voucherType || "JV").toUpperCase() + "-" + year + "-";
    const nextNum = (vCountByPrefix[prefix] || 0) + 1;
    vCountByPrefix[prefix] = nextNum;
    const voucherNo = prefix + String(nextNum).padStart(6, "0");
    voucherRowsToWrite.push({
      Voucher_ID: voucherId, Voucher_No: voucherNo, Voucher_Type: voucherType, Voucher_Date: journalDate,
      FY_ID: "", Narration: String(clean[0].narration || sourceType), Total_Debit: totalDebit, Total_Credit: totalCredit,
      Voucher_Status: "Posted", Reference_ID: String(sourceId), Created_By: session.userId, Created_At: now,
      Approved_By: session.userId, Approved_At: now, Posted_By: session.userId, Posted_At: now
    });
    clean.forEach((x, i) => jdRowsToWrite.push({
      Entry_ID: lines[i].Journal_ID, Voucher_ID: voucherId, Voucher_No: voucherNo, Entry_Date: journalDate, FY_ID: "",
      Account_ID: x.accountId || "", Account_Code: x.accountCode || "", Account_Name: x.accountName, Account_Type: x.accountType,
      Debit_Amount: Number(x.debit || 0), Credit_Amount: Number(x.credit || 0), PropertyID: x.propertyId || "", Ownership_ID: x.ownershipId || "",
      InvoiceID: x.invoiceId || "", Transaction_ID: x.transactionId || "", Expense_ID: x.expenseId || "", Narration: x.narration || "",
      Entry_Status: "Posted", Created_By: session.userId, Created_At: now
    }));
  });
  if (journalRowsToWrite.length) appendBatchByHeaders_(sh, journalRowsToWrite);
  if (voucherRowsToWrite.length) appendBatchByHeaders_(vr, voucherRowsToWrite);
  if (jdRowsToWrite.length) appendBatchByHeaders_(jd, jdRowsToWrite);
}

function listAccountingVouchers_(session,body){
  requireRole_(session,["Admin","Accountant","Committee"]);
  const ss=SpreadsheetApp.openById(session.databaseId),sh=voucherRegisterSheet_(ss);
  let rows=sheetObjects_(sh);if(body.voucherType)rows=rows.filter(x=>String(x.Voucher_Type)===String(body.voucherType));if(body.status)rows=rows.filter(x=>String(x.Voucher_Status)===String(body.status));
  return json_({status:"success",data:rows.slice(-Math.min(500,Math.max(1,Number(body.limit)||200))).reverse()});
}
function createAccountingVoucher_(session,body){
  requireRole_(session,["Admin","Accountant"]);const op=requireOperationId_(body),type=String(body.voucherType||"JV").toUpperCase(),date=cleanText_(body.voucherDate,10),narration=cleanText_(body.narration,500),lines=Array.isArray(body.lines)?body.lines:[];
  if(["RV","PV","JV","CV"].indexOf(type)<0)throw new Error("Invalid voucher type.");if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("A valid voucher date is required.");if(!narration||lines.length<2||lines.length>100)throw new Error("Narration and 2–100 journal lines are required.");
  const lock=LockService.getScriptLock();lock.waitLock(20000);try{const ss=SpreadsheetApp.openById(session.databaseId),ops=operationLedger_(ss),prior=findOperation_(ops,op);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});if(prior)throw new Error("Previous voucher operation is incomplete; reconcile before retrying.");
    const normalized=lines.map(x=>{const acc=accountById_(ss,x.accountId),d=Number(x.debit||0),c=Number(x.credit||0);if(!isFinite(d)||!isFinite(c)||d<0||c<0||(d>0&&c>0)||(d===0&&c===0))throw new Error("Each line must contain one positive debit or credit.");return {accountId:acc.Account_ID,accountCode:acc.Account_Code,accountName:acc.Account_Name,accountType:acc.Account_Type,debit:d,credit:c,propertyId:cleanText_(x.propertyId,80),ownershipId:cleanText_(x.ownershipId,80),narration:cleanText_(x.narration,300)||narration};});
    const dr=normalized.reduce((a,x)=>a+x.debit,0),cr=normalized.reduce((a,x)=>a+x.credit,0);if(Math.abs(dr-cr)>0.009)throw new Error("Total Debit must equal Total Credit before a voucher can be saved.");
    if(type==="CV"){if(normalized.some(x=>x.accountType!=="Asset")||normalized.filter(x=>x.debit>0).length!==1||normalized.filter(x=>x.credit>0).length!==1)throw new Error("Contra Voucher requires exactly one debit and one credit line, both Asset accounts.");}
    if(type==="RV"&&!normalized.some(x=>x.debit>0&&x.accountType==="Asset"))throw new Error("Receipt Voucher must debit a Cash or Bank (Asset) account.");
    if(type==="PV"&&!normalized.some(x=>x.credit>0&&x.accountType==="Asset"))throw new Error("Payment Voucher must credit a Cash or Bank (Asset) account.");
    const fyId=resolveAccountingFY_(ss,date,body.fyId||"");
    const id="VCH-"+randomHex_(8).toUpperCase(),no=nextVoucherNo_(ss,type,date),sh=voucherRegisterSheet_(ss),jd=journalDetailsSheet_(ss);writeOperation_(ops,op,"createAccountingVoucher",id,"STARTED",{});
    appendByHeaders_(sh,{Voucher_ID:id,Voucher_No:no,Voucher_Type:type,Voucher_Date:date,FY_ID:fyId,Narration:narration,Total_Debit:dr,Total_Credit:cr,Voucher_Status:"Pending Approval",Reference_ID:cleanText_(body.referenceId,100),Created_By:session.userId,Created_At:new Date()});
    normalized.forEach(x=>appendByHeaders_(jd,{Entry_ID:"ENT-"+randomHex_(8),Voucher_ID:id,Voucher_No:no,Entry_Date:date,FY_ID:fyId,Account_ID:x.accountId,Account_Code:x.accountCode,Account_Name:x.accountName,Account_Type:x.accountType,Debit_Amount:x.debit,Credit_Amount:x.credit,PropertyID:x.propertyId,Ownership_ID:x.ownershipId,Narration:x.narration,Entry_Status:"Pending Approval",Created_By:session.userId,Created_At:new Date()}));
    const result={voucherId:id,voucherNo:no,totalDebit:dr,totalCredit:cr,status:"Pending Approval"};writeOperation_(ops,op,"createAccountingVoucher",id,"DONE",result);auditEvent_(session,"CREATE","Voucher Register",id,"Created "+type+" "+no,"",result);return json_({status:"success",data:result});
  }finally{lock.releaseLock();}
}
function approveAccountingVoucher_(session,body){
  requireRole_(session,["Admin"]);const id=cleanText_(body.voucherId,100),shs=SpreadsheetApp.openById(session.databaseId),vr=voucherRegisterSheet_(shs),f=rowById_(vr,"Voucher_ID",id);if(!f)throw new Error("Voucher not found.");const v=objectFromRow_(f.headers,f.values);if(v.Voucher_Status!=="Pending Approval")throw new Error("Only pending vouchers can be approved.");updateByHeaders_(vr,f.row,{Voucher_Status:"Approved",Approved_By:session.userId,Approved_At:new Date()},["Voucher_ID","Voucher_No"]);auditEvent_(session,"APPROVE","Voucher Register",id,"Voucher approved",v,{Voucher_Status:"Approved"});return json_({status:"success"});
}
function postAccountingVoucher_(session,body){
  requireRole_(session,["Admin"]);const id=cleanText_(body.voucherId,100),op=requireOperationId_(body),lock=LockService.getScriptLock();lock.waitLock(20000);try{const ss=SpreadsheetApp.openById(session.databaseId),ops=operationLedger_(ss),prior=findOperation_(ops,op);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});if(prior)throw new Error("Previous posting is incomplete; reconcile before retrying.");const vr=voucherRegisterSheet_(ss),vf=rowById_(vr,"Voucher_ID",id);if(!vf)throw new Error("Voucher not found.");const v=objectFromRow_(vf.headers,vf.values);if(v.Voucher_Status!=="Approved")throw new Error("Only approved vouchers can be posted.");resolveAccountingFY_(ss,v.Voucher_Date,v.FY_ID);const jd=journalDetailsSheet_(ss),lines=sheetObjects_(jd).filter(x=>String(x.Voucher_ID)===id);if(lines.length<2)throw new Error("Voucher journal details are missing.");const entries=lines.map(x=>({accountCode:x.Account_Code,accountId:x.Account_ID,accountName:x.Account_Name,accountType:x.Account_Type,debit:Number(x.Debit_Amount||0),credit:Number(x.Credit_Amount||0),propertyId:x.PropertyID,ownershipId:x.Ownership_ID,narration:x.Narration}));const dr=entries.reduce((a,x)=>a+x.debit,0),cr=entries.reduce((a,x)=>a+x.credit,0);if(Math.abs(dr-cr)>0.009)throw new Error("Voucher is not balanced.");writeOperation_(ops,op,"postAccountingVoucher",id,"STARTED",{});postJournalEntry_(ss,v.Voucher_Type,id,v.Voucher_Date,entries,session);updateByHeaders_(vr,vf.row,{Voucher_Status:"Posted",Posted_By:session.userId,Posted_At:new Date()},["Voucher_ID","Voucher_No"]);lines.forEach(x=>{const r=rowById_(jd,"Entry_ID",x.Entry_ID);if(r)updateByHeaders_(jd,r.row,{Entry_Status:"Posted"},["Entry_ID","Voucher_ID"]);});const result={voucherId:id,voucherNo:v.Voucher_No,totalDebit:dr,totalCredit:cr,status:"Posted"};writeOperation_(ops,op,"postAccountingVoucher",id,"DONE",result);auditEvent_(session,"POST","Voucher Register",id,"Voucher posted to General Ledger","",result);return json_({status:"success",data:result});}finally{lock.releaseLock();}
}
function cancelAccountingVoucher_(session,body){
  requireRole_(session,["Admin"]);const id=cleanText_(body.voucherId,100),reason=cleanText_(body.reason,300);if(!reason)throw new Error("Cancellation reason is required.");const ss=SpreadsheetApp.openById(session.databaseId),vr=voucherRegisterSheet_(ss),f=rowById_(vr,"Voucher_ID",id);if(!f)throw new Error("Voucher not found.");const v=objectFromRow_(f.headers,f.values);if(v.Voucher_Status==="Posted")throw new Error("Posted vouchers cannot be cancelled. Create a reversal voucher.");if(["Cancelled","Rejected"].includes(v.Voucher_Status))throw new Error("Voucher is already closed.");updateByHeaders_(vr,f.row,{Voucher_Status:"Cancelled",Cancelled_By:session.userId,Cancelled_At:new Date(),Cancellation_Reason:reason},["Voucher_ID","Voucher_No"]);const jd=journalDetailsSheet_(ss);sheetObjects_(jd).filter(x=>String(x.Voucher_ID)===id).forEach(x=>{const r=rowById_(jd,"Entry_ID",x.Entry_ID);if(r)updateByHeaders_(jd,r.row,{Entry_Status:"Cancelled"},["Entry_ID","Voucher_ID"]);});auditEvent_(session,"CANCEL","Voucher Register",id,reason,v,{Voucher_Status:"Cancelled"});return json_({status:"success"});
}
function getAccountingBook_(session,body){
  requireRole_(session,["Admin","Accountant","Committee"]);const ss=SpreadsheetApp.openById(session.databaseId),j=journalSheet_(ss);let rows=sheetObjects_(j).filter(x=>String(x.Status)==="Posted");if(body.fromDate)rows=rows.filter(x=>String(x.Journal_Date).slice(0,10)>=String(body.fromDate));if(body.toDate)rows=rows.filter(x=>String(x.Journal_Date).slice(0,10)<=String(body.toDate));if(body.accountCode)rows=rows.filter(x=>String(x.Account_Code)===String(body.accountCode));if(body.sourceType)rows=rows.filter(x=>String(x.Source_Type)===String(body.sourceType));const dr=rows.reduce((a,x)=>a+Number(x.Debit||0),0),cr=rows.reduce((a,x)=>a+Number(x.Credit||0),0);return json_({status:"success",data:rows.slice(-1000).reverse(),summary:{totalDebit:dr,totalCredit:cr,balanced:Math.abs(dr-cr)<0.01,lineCount:rows.length}});
}
function postOpeningBalances_(session,body){
  requireRole_(session,["Admin"]);
  const op=requireOperationId_(body),entries=Array.isArray(body.entries)?body.entries:[];
  if(!entries.length||entries.length>100)throw new Error("Provide between 1 and 100 opening balance lines.");
  const normalized=entries.map(x=>({accountName:cleanText_(x.accountName,120),accountType:cleanText_(x.accountType,40),debit:Number(x.debit||0),credit:Number(x.credit||0),accountCode:cleanText_(x.accountCode,40)}));
  if(normalized.some(x=>!x.accountName||!["Asset","Liability","Equity","Fund"].includes(x.accountType)||!isFinite(x.debit)||!isFinite(x.credit)||x.debit<0||x.credit<0||(x.debit>0&&x.credit>0)))throw new Error("Each opening line needs an account, Asset/Liability/Equity type and one non-negative debit or credit.");
  const dr=normalized.reduce((a,x)=>a+x.debit,0),cr=normalized.reduce((a,x)=>a+x.credit,0);
  if(Math.abs(dr-cr)>0.009)throw new Error("Opening balances must have equal total debit and credit.");
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try{
    const ss=SpreadsheetApp.openById(session.databaseId),ledger=operationLedger_(ss),prior=findOperation_(ledger,op);
    if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
    if(prior)throw new Error("Opening balance posting is incomplete; reconcile before retrying.");
    const j=journalSheet_(ss),already=sheetObjects_(j).some(x=>x.Source_Type==="Opening Balance"&&x.Status==="Posted");
    if(already)throw new Error("Opening balances have already been posted. Use a reviewed adjustment journal instead.");
    writeOperation_(ledger,op,"postOpeningBalances","OPENING","STARTED",{});
    const batch="OPEN-"+randomHex_(8).toUpperCase();
    const rows=postJournalEntry_(ss,"Opening Balance",batch,cleanText_(body.effectiveDate,20)||new Date(),normalized.map(x=>({accountCode:x.accountCode,accountName:x.accountName,accountType:x.accountType,debit:x.debit,credit:x.credit,narration:"Approved opening balance"})),session);
    const result={batchId:batch,lineCount:rows.length,totalDebit:dr,totalCredit:cr};
    writeOperation_(ledger,op,"postOpeningBalances",batch,"DONE",result);
    clearFundBalanceCache_(session.societyCode);
    auditEvent_(session,"CREATE","Opening Balance",batch,"Opening balances posted as a balanced journal batch","",result);
    return json_({status:"success",data:result});
  }finally{lock.releaseLock();}
}

/**
 * Pure report builder: one row per Ownership_ID, not one row per OwnerID.
 * This preserves historical liability when a flat changes ownership.
 */
function cleanAllocInvoiceRef_(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const errTokens = { "UNALLOCATED_ADVANCE": true, "#N/A": true, "#VALUE!": true, "#REF!": true, "#NAME?": true };
  return errTokens[s.toUpperCase()] ? "" : s;
}

function validateOwnershipBalanceEquations_(rows) {
  const discrepancies = [];
  const list = rows || [];
  list.forEach(r => {
    const billed = fundMoney_(Math.max(0, Number(r.Total_Billed || 0)));
    const paid = fundMoney_(Math.max(0, Number(r.Total_Paid || 0)));
    const actualOutstanding = fundMoney_(Math.max(0, Number(r.Outstanding || 0)));
    const expectedOutstanding = fundMoney_(Math.max(0, billed - paid));
    if (Math.abs(actualOutstanding - expectedOutstanding) > 0.01) {
      discrepancies.push({
        Ownership_ID: String(r.Ownership_ID || ""),
        PropertyID: String(r.PropertyID || ""),
        Total_Billed: billed,
        Total_Paid: paid,
        Outstanding: actualOutstanding,
        Expected_Outstanding: expectedOutstanding
      });
    }
  });
  return {
    valid: discrepancies.length === 0,
    checkedCount: list.length,
    discrepancyCount: discrepancies.length,
    discrepancies
  };
}

function buildOwnershipOutstandingRows_(invoiceRows, ownershipRows, propertyRows, ownerRows, receiptRows, billRows, rateRows) {
  function normName_(v) {
    return String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
  }
  function normPurpose_(v) {
    const s = String(v || "").trim().replace(/\s+/g, " ");
    return s || "General / Unspecified";
  }
  const ownershipByIdUpper = {};
  (ownershipRows || []).forEach(x => {
    const id = String(x.Ownership_ID || x.OwnershipID || "").trim();
    if (id) ownershipByIdUpper[id.toUpperCase()] = x;
  });
  const propertyByIdUpper = {};
  const flatToPropIdsUpper = {};
  (propertyRows || []).forEach(x => {
    const id = String(x.PropertyID || x.Property_ID || "").trim();
    if (id) propertyByIdUpper[id.toUpperCase()] = x;
    const flat = String(x.Flat_No || x["Flat No."] || "").trim().toLowerCase();
    if (id && flat) {
      if (!flatToPropIdsUpper[flat]) flatToPropIdsUpper[flat] = {};
      flatToPropIdsUpper[flat][id] = true;
    }
  });
  function resolveCanonicalPropertyId_(rawProp) {
    const trimmed = String(rawProp || "").trim();
    if (!trimmed) return "";
    if (propertyByIdUpper[trimmed.toUpperCase()]) {
      const matched = propertyByIdUpper[trimmed.toUpperCase()];
      return String(matched.PropertyID || matched.Property_ID || trimmed).trim();
    }
    const candMap = flatToPropIdsUpper[trimmed.toLowerCase()];
    const candKeys = candMap ? Object.keys(candMap) : [];
    if (candKeys.length === 1) return candKeys[0];
    return trimmed;
  }
  const ownerByIdUpper = {};
  (ownerRows || []).forEach(x => {
    const id = String(x.OwnerID || x.Owner_ID || "").trim();
    if (id) ownerByIdUpper[id.toUpperCase()] = x;
  });
  const rateByIdUpper = {};
  (rateRows || []).forEach(x => {
    const id = String(x.RateID || x.Rate_ID || "").trim();
    if (id) rateByIdUpper[id.toUpperCase()] = x;
  });

  const receiptByTxnUpper = {};
  const receiptByRecNoUpper = {};
  const lastConfirmedReceiptDateByOwnershipUpper = {};
  const lastConfirmedReceiptDateByPropOwnerUpper = {};
  function maxDateStr_(a, b) {
    const sa = String(a || "").trim();
    const sb = String(b || "").trim();
    if (!sa) return sb;
    if (!sb) return sa;
    return sb > sa ? sb : sa;
  }
  function upsertReceiptLookup_(map, key, meta) {
    if (!key) return;
    const existing = map[key];
    if (!existing || existing.status !== "confirmed" || meta.status === "confirmed") {
      map[key] = meta;
    }
  }
  (receiptRows || []).forEach(r => {
    const recDate = fundDateKey_(r.Date_Of_Received) || fundDateKey_(r.Receipt_Date) || fundDateKey_(r.Date_Of_Receipt) || fundDateKey_(r.Payment_Date) || fundDateKey_(r.Created_At);
    const meta = {
      status: String(r.Receipt_Status || r.Status || "").trim().toLowerCase(),
      ownerId: String(r.OwnerID || r.Owner_ID || "").trim(),
      ownerName: String(r.Owner_Name || "").trim(),
      ownershipId: String(r.Ownership_ID || r.OwnershipID || "").trim(),
      propertyId: resolveCanonicalPropertyId_(String(r.PropertyID || r.Property_ID || "").trim()),
      recDate: recDate
    };
    const txnId = String(r.Transaction_ID || r.TransactionID || r.Txn_ID || "").trim().toUpperCase();
    const recNo = String(r.Receipt_Number || r.Receipt_No || r.ReceiptNo || "").trim().toUpperCase();
    upsertReceiptLookup_(receiptByTxnUpper, txnId, meta);
    upsertReceiptLookup_(receiptByRecNoUpper, recNo, meta);
    if (meta.status === "confirmed" && recDate) {
      if (meta.ownershipId) {
        const ownUp = meta.ownershipId.toUpperCase();
        lastConfirmedReceiptDateByOwnershipUpper[ownUp] = maxDateStr_(lastConfirmedReceiptDateByOwnershipUpper[ownUp], recDate);
      } else if (meta.propertyId && meta.ownerId) {
        const poKey = meta.propertyId.toUpperCase() + "::" + meta.ownerId.toUpperCase();
        lastConfirmedReceiptDateByPropOwnerUpper[poKey] = maxDateStr_(lastConfirmedReceiptDateByPropOwnerUpper[poKey], recDate);
      }
    }
  });

  const excludedStatuses = { cancelled: true, canceled: true, draft: true, pending_approval: true, "pending approval": true };
  const issuedInvoiceByIdUpper = {};
  const issuedInvoicesByNumberUpper = {};
  const excludedInvoiceByIdUpper = {};
  const excludedInvoiceByNumberUpper = {};
  const keyByUpperKey = {};
  const keysByPropertyAndOwnerUpper = {};
  const keysByPropertyUpper = {};
  const grouped = {};
  const lastInvoicePeriodByPurpose = {};

  (invoiceRows || []).forEach(inv => {
    const invId = cleanAllocInvoiceRef_(inv.InvoiceID || inv.Invoice_ID);
    const invNum = cleanAllocInvoiceRef_(inv.Invoice_Number || inv.Invoice_No);
    const statusRaw = String(inv.Invoice_Status || "").trim().toLowerCase();
    if (excludedStatuses[statusRaw]) {
      if (invId) excludedInvoiceByIdUpper[invId.toUpperCase()] = true;
      if (invNum) excludedInvoiceByNumberUpper[invNum.toUpperCase()] = true;
      return;
    }
    const rawOwnershipId = String(inv.Ownership_ID || inv.OwnershipID || "").trim();
    const history = rawOwnershipId ? (ownershipByIdUpper[rawOwnershipId.toUpperCase()] || {}) : {};
    const ownershipId = String(history.Ownership_ID || rawOwnershipId).trim();
    const propertyId = resolveCanonicalPropertyId_(String(inv.PropertyID || inv.Property_ID || history.PropertyID || "").trim());
    const ownerId = String(inv.OwnerID || inv.Owner_ID || history.OwnerID || "").trim();
    const key = ownershipId || ("UNLINKED:" + propertyId + ":" + ownerId);
    keyByUpperKey[key.toUpperCase()] = key;

    if (propertyId) {
      const pKey = propertyId.toUpperCase();
      if (!keysByPropertyUpper[pKey]) keysByPropertyUpper[pKey] = {};
      keysByPropertyUpper[pKey][key] = true;
    }
    if (propertyId && ownerId) {
      const poKey = propertyId.toUpperCase() + "::" + ownerId.toUpperCase();
      if (!keysByPropertyAndOwnerUpper[poKey]) keysByPropertyAndOwnerUpper[poKey] = {};
      keysByPropertyAndOwnerUpper[poKey][key] = true;
    }

    const property = propertyId ? (propertyByIdUpper[propertyId.toUpperCase()] || {}) : {};
    const owner = ownerId ? (ownerByIdUpper[ownerId.toUpperCase()] || {}) : {};
    const ownerName = String(inv.Owner_Name || owner.Owner_Name || "").trim();
    const meta = {
      key,
      invId,
      invNum,
      ownershipId,
      propertyId,
      ownerId,
      ownerName
    };
    if (invId) issuedInvoiceByIdUpper[invId.toUpperCase()] = meta;
    if (invNum) {
      const numKey = invNum.toUpperCase();
      if (!issuedInvoicesByNumberUpper[numKey]) issuedInvoicesByNumberUpper[numKey] = [];
      issuedInvoicesByNumberUpper[numKey].push(meta);
    }

    const floorRaw = property.Floor_No !== undefined && property.Floor_No !== ""
      ? property.Floor_No
      : (property["Floor No."] !== undefined && property["Floor No."] !== ""
        ? property["Floor No."]
        : (property["Floor No"] !== undefined && property["Floor No"] !== ""
          ? property["Floor No"]
          : (inv.Floor_No !== undefined ? inv.Floor_No : "")));

    if (!grouped[key]) {
      grouped[key] = {
        Ownership_ID: ownershipId || "Not linked",
        PropertyID: propertyId,
        Flat_No: String(inv.Flat_Number || inv.Flat_No || property.Flat_No || property["Flat No."] || ""),
        Floor_No: floorRaw === null || floorRaw === undefined ? "" : floorRaw,
        OwnerID: ownerId,
        Owner_Name: ownerName,
        Ownership_Start_Date: history.Ownership_Start_Date || "",
        Ownership_End_Date: history.Ownership_End_Date || "",
        Ownership_Status: history.Ownership_Status || "Historical record not found",
        Invoice_Count: 0,
        Total_Billed: 0,
        Total_Paid: 0,
        Outstanding: 0,
        Data_Link_Status: ownershipId && history.Ownership_ID ? "Linked" : "Needs review",
        _legacyPaid: 0,
        _hasOwnershipId: Boolean(ownershipId),
        _invoices: []
      };
    } else {
      if (grouped[key].Floor_No === "" && floorRaw !== "" && floorRaw !== null && floorRaw !== undefined) {
        grouped[key].Floor_No = floorRaw;
      }
      if (!grouped[key].OwnerID && ownerId) grouped[key].OwnerID = ownerId;
      if (!grouped[key].Owner_Name && ownerName) grouped[key].Owner_Name = ownerName;
      if (!grouped[key].PropertyID && propertyId) grouped[key].PropertyID = propertyId;
    }

    const net = Math.max(0, fundMoney_(inv.Net_Charge_Amount));
    const legacyPaid = Math.max(0, fundMoney_(inv.Paid_Amount));
    const refDate =
      fundDateKey_(inv.Billing_Date) ||
      fundDateKey_(inv.Bill_Period_From) ||
      fundDateKey_(inv.Due_Date) ||
      fundDateKey_(inv.Created_At);
    const rateId = String(inv.RateID || inv.Rate_ID || "").trim();
    const rateObj = rateId ? (rateByIdUpper[rateId.toUpperCase()] || null) : null;
    const purpose = normPurpose_(inv.Purpose || (rateObj && rateObj.Purpose));
    const invFromMonth = extractBillPeriodMonthKey_(inv.Bill_Period_From);
    const invToMonth = extractBillPeriodMonthKey_(inv.Bill_Period_To);
    const effectiveTo = invToMonth || invFromMonth;
    const effectiveFrom = invFromMonth || invToMonth;
    const hasExplicitFrom = Boolean(invFromMonth);
    if (effectiveTo) {
      const pKey = purpose.toLowerCase();
      const prev = lastInvoicePeriodByPurpose[pKey];
      if (
        !prev ||
        effectiveTo > prev.to ||
        (effectiveTo === prev.to &&
          ((hasExplicitFrom && !prev.hasExplicitFrom) ||
            (hasExplicitFrom === prev.hasExplicitFrom && effectiveFrom > prev.from)))
      ) {
        lastInvoicePeriodByPurpose[pKey] = { from: effectiveFrom, to: effectiveTo, hasExplicitFrom: hasExplicitFrom };
      }
    }
    grouped[key].Invoice_Count++;
    grouped[key].Total_Billed = fundMoney_(grouped[key].Total_Billed + net);
    grouped[key]._legacyPaid = fundMoney_(grouped[key]._legacyPaid + legacyPaid);
    grouped[key]._invoices.push({
      invId,
      invNum,
      net,
      refDate,
      billPeriodFrom: inv.Bill_Period_From,
      billPeriodTo: inv.Bill_Period_To,
      purpose
    });
  });

  function pickBestInvoiceByNumber_(candidates, rowOwnershipId, rowPropId, rowOwnerId) {
    if (!candidates || candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    if (rowOwnershipId) {
      const byOwn = candidates.find(c => c.ownershipId && c.ownershipId.toUpperCase() === rowOwnershipId.toUpperCase());
      if (byOwn) return byOwn;
    }
    if (rowPropId && rowOwnerId) {
      const byPropOwner = candidates.find(c =>
        c.propertyId.toUpperCase() === rowPropId.toUpperCase() &&
        c.ownerId.toUpperCase() === rowOwnerId.toUpperCase()
      );
      if (byPropOwner) return byPropOwner;
    }
    if (rowPropId) {
      const byProp = candidates.find(c => c.propertyId.toUpperCase() === rowPropId.toUpperCase());
      if (byProp) return byProp;
    }
    return candidates[0];
  }

  // Check Paid from Bill Wise Details against mentioned Invoice (InvoiceID / Invoice_Number) and Owner wise
  const allocatedByOwnership = {};
  const allocatedByInvoiceKey = {};
  const unassignedAllocatedByOwnership = {};
  const lastPaymentDateByOwnership = {};
  const lastPaymentDateByInvoiceKey = {};
  const unassignedLastPaymentDateByOwnership = {};
  (billRows || []).forEach(b => {
    if (isExcludedAllocationRow_(b)) return;

    const txnIdUpper = String(b.Transaction_ID || b.TransactionID || b.Txn_ID || b.Receipt_Transaction_ID || "").trim().toUpperCase();
    const recInfo = txnIdUpper
      ? (receiptByTxnUpper[txnIdUpper] || receiptByRecNoUpper[txnIdUpper] || null)
      : null;
    if (recInfo && recInfo.status !== "confirmed") return;

    const amtVal = b.Allocated_Amount !== undefined && b.Allocated_Amount !== ""
      ? b.Allocated_Amount
      : (b.Allocation_Amount !== undefined && b.Allocation_Amount !== ""
        ? b.Allocation_Amount
        : (b.Allocated_Amt !== undefined && b.Allocated_Amt !== "" ? b.Allocated_Amt : b.Allocation_Amt));
    const allocatedAmt = Math.max(0, fundMoney_(amtVal));
    if (allocatedAmt <= 0) return;

    const rowInvId = cleanAllocInvoiceRef_(b.InvoiceID || b.Invoice_ID);
    const rowInvNum = cleanAllocInvoiceRef_(b.Invoice_Number || b.Invoice_No);
    const rowOwnershipId = String(b.Ownership_ID || b.OwnershipID || "").trim() || (recInfo ? recInfo.ownershipId : "");
    const rowPropId = resolveCanonicalPropertyId_(String(b.PropertyID || b.Property_ID || "").trim() || (recInfo ? recInfo.propertyId : ""));
    const rowOwnerId = String(b.OwnerID || b.Owner_ID || "").trim() || (recInfo ? recInfo.ownerId : "");
    const resolvedRowOwner = rowOwnerId ? (ownerByIdUpper[rowOwnerId.toUpperCase()] || {}) : {};
    const rowOwnerName = String(b.Owner_Name || "").trim() || (recInfo ? recInfo.ownerName : "") || String(resolvedRowOwner.Owner_Name || "").trim();

    let resolvedKey = "";
    const matchedInv =
      (rowInvId ? issuedInvoiceByIdUpper[rowInvId.toUpperCase()] : null) ||
      (rowInvNum ? pickBestInvoiceByNumber_(issuedInvoicesByNumberUpper[rowInvNum.toUpperCase()], rowOwnershipId, rowPropId, rowOwnerId) : null) ||
      (rowInvId ? pickBestInvoiceByNumber_(issuedInvoicesByNumberUpper[rowInvId.toUpperCase()], rowOwnershipId, rowPropId, rowOwnerId) : null) ||
      (rowInvNum ? issuedInvoiceByIdUpper[rowInvNum.toUpperCase()] : null);

    if ((rowInvId || rowInvNum) && !matchedInv) {
      const refsExcluded =
        (rowInvId && (excludedInvoiceByIdUpper[rowInvId.toUpperCase()] || excludedInvoiceByNumberUpper[rowInvId.toUpperCase()])) ||
        (rowInvNum && (excludedInvoiceByNumberUpper[rowInvNum.toUpperCase()] || excludedInvoiceByIdUpper[rowInvNum.toUpperCase()]));
      if (refsExcluded) return;
    }

    if (matchedInv) {
      const entry = grouped[matchedInv.key];
      const targetOwnerId = matchedInv.ownerId || String((entry && entry.OwnerID) || "").trim();
      const targetOwnerMaster = targetOwnerId ? (ownerByIdUpper[targetOwnerId.toUpperCase()] || {}) : {};
      const targetOwnerName = matchedInv.ownerName || String((entry && entry.Owner_Name) || targetOwnerMaster.Owner_Name || "").trim();
      const matchedOwnershipPair = Boolean(
        rowOwnershipId && matchedInv.ownershipId && rowOwnershipId.toUpperCase() === matchedInv.ownershipId.toUpperCase()
      );

      if (rowOwnerId && targetOwnerId && rowOwnerId.toUpperCase() !== targetOwnerId.toUpperCase()) return;
      if (!matchedOwnershipPair && (!rowOwnerId || !targetOwnerId) && rowOwnerName && targetOwnerName && normName_(rowOwnerName) !== normName_(targetOwnerName)) return;
      if (rowOwnershipId && matchedInv.ownershipId && rowOwnershipId.toUpperCase() !== matchedInv.ownershipId.toUpperCase()) return;
      if (rowPropId && matchedInv.propertyId && rowPropId.toUpperCase() !== matchedInv.propertyId.toUpperCase()) return;
      resolvedKey = matchedInv.key;
      const invAllocKey = matchedInv.invId
        ? ("ID:" + matchedInv.invId.toUpperCase())
        : (matchedInv.invNum ? ("NUM:" + matchedInv.invNum.toUpperCase()) : "");
      if (invAllocKey) {
        allocatedByInvoiceKey[invAllocKey] = fundMoney_((allocatedByInvoiceKey[invAllocKey] || 0) + allocatedAmt);
        const allocPayDate = (recInfo && recInfo.recDate) || fundDateKey_(b.Allocation_Date) || fundDateKey_(b.Payment_Date) || fundDateKey_(b.Receipt_Date) || fundDateKey_(b.Created_At);
        if (allocPayDate) {
          lastPaymentDateByInvoiceKey[invAllocKey] = maxDateStr_(lastPaymentDateByInvoiceKey[invAllocKey], allocPayDate);
        }
      }
    } else {
      if (rowOwnershipId) {
        resolvedKey = keyByUpperKey[rowOwnershipId.toUpperCase()] || "";
      } else if (rowPropId && rowOwnerId) {
        const unlinkedKey = keyByUpperKey[("UNLINKED:" + rowPropId + ":" + rowOwnerId).toUpperCase()];
        if (unlinkedKey) {
          resolvedKey = unlinkedKey;
        } else {
          const candMap = keysByPropertyAndOwnerUpper[rowPropId.toUpperCase() + "::" + rowOwnerId.toUpperCase()];
          const candKeys = candMap ? Object.keys(candMap) : [];
          if (candKeys.length === 1) resolvedKey = candKeys[0];
        }
      } else if (rowPropId && rowOwnerName) {
        const propCandMap = keysByPropertyUpper[rowPropId.toUpperCase()];
        if (propCandMap) {
          const nameMatches = Object.keys(propCandMap).filter(k => {
            const g = grouped[k];
            return g && normName_(g.Owner_Name) === normName_(rowOwnerName);
          });
          if (nameMatches.length === 1) resolvedKey = nameMatches[0];
        }
      } else if (rowPropId) {
        const propCandMap = keysByPropertyUpper[rowPropId.toUpperCase()];
        const propCands = propCandMap ? Object.keys(propCandMap) : [];
        if (propCands.length === 1) resolvedKey = propCands[0];
      }
      if (!resolvedKey || !grouped[resolvedKey]) return;

      const entry = grouped[resolvedKey];
      const targetOwnerId = String(entry.OwnerID || "").trim();
      const targetOwnerName = String(entry.Owner_Name || "").trim();
      const matchedOwnershipPair = Boolean(
        rowOwnershipId && entry._hasOwnershipId && rowOwnershipId.toUpperCase() === String(entry.Ownership_ID || "").trim().toUpperCase()
      );
      if (rowOwnerId && targetOwnerId && rowOwnerId.toUpperCase() !== targetOwnerId.toUpperCase()) return;
      if (!matchedOwnershipPair && (!rowOwnerId || !targetOwnerId) && rowOwnerName && targetOwnerName && normName_(rowOwnerName) !== normName_(targetOwnerName)) return;
      if (rowPropId && entry.PropertyID && rowPropId.toUpperCase() !== String(entry.PropertyID).trim().toUpperCase()) return;
      unassignedAllocatedByOwnership[resolvedKey] = fundMoney_((unassignedAllocatedByOwnership[resolvedKey] || 0) + allocatedAmt);
      const unassignedPayDate = (recInfo && recInfo.recDate) || fundDateKey_(b.Allocation_Date) || fundDateKey_(b.Payment_Date) || fundDateKey_(b.Receipt_Date) || fundDateKey_(b.Created_At);
      if (unassignedPayDate) {
        unassignedLastPaymentDateByOwnership[resolvedKey] = maxDateStr_(unassignedLastPaymentDateByOwnership[resolvedKey], unassignedPayDate);
      }
    }

    allocatedByOwnership[resolvedKey] = fundMoney_((allocatedByOwnership[resolvedKey] || 0) + allocatedAmt);
    const payDate = (recInfo && recInfo.recDate) || fundDateKey_(b.Allocation_Date) || fundDateKey_(b.Payment_Date) || fundDateKey_(b.Receipt_Date) || fundDateKey_(b.Created_At);
    if (payDate) {
      lastPaymentDateByOwnership[resolvedKey] = maxDateStr_(lastPaymentDateByOwnership[resolvedKey], payDate);
    }
  });

  const useBillWiseAllocations = Array.isArray(billRows);
  let unlinkedInvoiceCount = 0;
  const purposeRows = [];

  const allEvaluatedRows = Object.keys(grouped).map(key => {
    const g = grouped[key];
    const paid = useBillWiseAllocations ? (allocatedByOwnership[key] || 0) : g._legacyPaid;
    const totalPaid = fundMoney_(Math.max(0, paid));
    const outstanding = Math.max(0, fundMoney_(g.Total_Billed - totalPaid));
    if (!g._hasOwnershipId && outstanding > 0) unlinkedInvoiceCount += g.Invoice_Count;

    const sortedInvs = (g._invoices || []).slice().sort((a, b) => {
      if (a.refDate && b.refDate) return a.refDate.localeCompare(b.refDate);
      if (a.refDate) return -1;
      if (b.refDate) return 1;
      return 0;
    });
    let remainingUnassigned = useBillWiseAllocations ? (unassignedAllocatedByOwnership[key] || 0) : g._legacyPaid;
    const unassignedPayDate = unassignedLastPaymentDateByOwnership[key] || "";
    const poKey = (g.PropertyID && g.OwnerID) ? (String(g.PropertyID).trim().toUpperCase() + "::" + String(g.OwnerID).trim().toUpperCase()) : "";
    const poCandMap = poKey ? keysByPropertyAndOwnerUpper[poKey] : null;
    const uniquePropOwnerReceiptDate = (poCandMap && Object.keys(poCandMap).length === 1) ? (lastConfirmedReceiptDateByPropOwnerUpper[poKey] || "") : "";
    const ownershipPayDate = maxDateStr_(
      lastPaymentDateByOwnership[key],
      maxDateStr_(
        g._hasOwnershipId ? (lastConfirmedReceiptDateByOwnershipUpper[String(g.Ownership_ID || "").trim().toUpperCase()] || "") : "",
        uniquePropOwnerReceiptDate
      )
    );
    const remainingByInvKey = {};
    const invoiceOutcomes = [];

    sortedInvs.forEach(invItem => {
      const invAllocKey = invItem.invId
        ? ("ID:" + invItem.invId.toUpperCase())
        : (invItem.invNum ? ("NUM:" + invItem.invNum.toUpperCase()) : "");
      if (invAllocKey && !Object.prototype.hasOwnProperty.call(remainingByInvKey, invAllocKey)) {
        remainingByInvKey[invAllocKey] = useBillWiseAllocations ? (allocatedByInvoiceKey[invAllocKey] || 0) : 0;
      }
      const availAlloc = invAllocKey ? (remainingByInvKey[invAllocKey] || 0) : 0;
      const appliedDirect = Math.min(invItem.net, availAlloc);
      if (invAllocKey) remainingByInvKey[invAllocKey] = fundMoney_(availAlloc - appliedDirect);
      let invDue = Math.max(0, fundMoney_(invItem.net - appliedDirect));
      let appliedUnassigned = 0;
      if (invDue > 0 && remainingUnassigned > 0) {
        appliedUnassigned = Math.min(invDue, remainingUnassigned);
        invDue = fundMoney_(invDue - appliedUnassigned);
        remainingUnassigned = fundMoney_(remainingUnassigned - appliedUnassigned);
      }
      const directPayDate = invAllocKey ? (lastPaymentDateByInvoiceKey[invAllocKey] || "") : "";
      const invPayDate = maxDateStr_(
        (appliedDirect > 0 || directPayDate) ? directPayDate : "",
        appliedUnassigned > 0 ? unassignedPayDate : ""
      );
      invoiceOutcomes.push({
        invId: invItem.invId,
        invNum: invItem.invNum,
        purpose: invItem.purpose,
        net: invItem.net,
        paid: Math.max(0, fundMoney_(invItem.net - invDue)),
        due: invDue,
        refDate: invItem.refDate,
        billPeriodFrom: invItem.billPeriodFrom,
        billPeriodTo: invItem.billPeriodTo,
        lastPaymentDate: invPayDate
      });
    });

    const outcomeDueSum = fundMoney_(invoiceOutcomes.reduce((s, it) => s + it.due, 0));
    let residualCredit = Math.max(0, fundMoney_(outcomeDueSum - outstanding));
    if (residualCredit > 0) {
      invoiceOutcomes.forEach(it => {
        if (it.due > 0 && residualCredit > 0) {
          const absorb = Math.min(it.due, residualCredit);
          it.due = fundMoney_(it.due - absorb);
          it.paid = fundMoney_(it.net - it.due);
          residualCredit = fundMoney_(residualCredit - absorb);
        }
      });
    }

    let pendingInvoiceCount = 0;
    let oldestPendingDate = "";
    let dueMonths = 0;
    const countedDueInvoiceKeys = {};

    const purposeBuckets = {};
    invoiceOutcomes.forEach((it, idx) => {
      const pKey = it.purpose.toLowerCase();
      if (!purposeBuckets[pKey]) {
        purposeBuckets[pKey] = {
          purpose: it.purpose,
          invoiceCount: 0,
          pendingInvoiceCount: 0,
          totalBilled: 0,
          totalPaid: 0,
          outstanding: 0,
          oldestPendingDate: "",
          lastPaymentDate: "",
          dueMonths: 0,
          _countedDueInvoiceKeys: {}
        };
      }
      const pb = purposeBuckets[pKey];
      pb.invoiceCount++;
      pb.totalBilled = fundMoney_(pb.totalBilled + it.net);
      pb.totalPaid = fundMoney_(pb.totalPaid + it.paid);
      pb.outstanding = fundMoney_(pb.outstanding + it.due);
      if (it.lastPaymentDate) {
        pb.lastPaymentDate = maxDateStr_(pb.lastPaymentDate, it.lastPaymentDate);
      }
      if (it.due > 0) {
        pendingInvoiceCount++;
        if (it.refDate && (!oldestPendingDate || it.refDate < oldestPendingDate)) {
          oldestPendingDate = it.refDate;
        }
        pb.pendingInvoiceCount++;
        if (it.refDate && (!pb.oldestPendingDate || it.refDate < pb.oldestPendingDate)) {
          pb.oldestPendingDate = it.refDate;
        }

        if (isInvoiceDueMonthEligible_(it.net, it.due)) {
          const invDueMonths = calculateInvoiceDueMonths_(it.billPeriodFrom, it.billPeriodTo);
          if (invDueMonths > 0) {
            const dedupeKey = it.invId
              ? ("ID:" + it.invId.toUpperCase())
              : (it.invNum ? ("NUM:" + it.invNum.toUpperCase()) : ("IDX:" + idx));
            if (!countedDueInvoiceKeys[dedupeKey]) {
              countedDueInvoiceKeys[dedupeKey] = true;
              dueMonths += invDueMonths;
            }
            if (!pb._countedDueInvoiceKeys[dedupeKey]) {
              pb._countedDueInvoiceKeys[dedupeKey] = true;
              pb.dueMonths += invDueMonths;
            }
          }
        }
      }
    });

    const purposeBreakdown = Object.values(purposeBuckets)
      .filter(pb => pb.outstanding > 0)
      .map(pb => ({
        purpose: pb.purpose,
        invoiceCount: pb.invoiceCount,
        pendingInvoiceCount: pb.pendingInvoiceCount,
        totalBilled: pb.totalBilled,
        totalPaid: pb.totalPaid,
        outstanding: pb.outstanding,
        oldestPendingDate: pb.oldestPendingDate,
        lastPaymentDate: pb.lastPaymentDate || (pb.totalPaid > 0 ? maxDateStr_(unassignedPayDate, ownershipPayDate) : ""),
        dueMonths: pb.dueMonths
      }));

    let combinedLastPaymentDate = ownershipPayDate;
    purposeBreakdown.forEach(pb => {
      combinedLastPaymentDate = maxDateStr_(combinedLastPaymentDate, pb.lastPaymentDate);
    });

    if (outstanding > 0) {
      purposeBreakdown.forEach(pb => {
        purposeRows.push({
          Ownership_ID: g.Ownership_ID,
          PropertyID: g.PropertyID,
          Flat_No: g.Flat_No,
          Floor_No: g.Floor_No,
          OwnerID: g.OwnerID,
          Owner_Name: g.Owner_Name,
          Ownership_Start_Date: g.Ownership_Start_Date,
          Ownership_End_Date: g.Ownership_End_Date,
          Ownership_Status: g.Ownership_Status,
          Purpose: pb.purpose,
          Invoice_Count: pb.invoiceCount,
          Pending_Invoice_Count: pb.pendingInvoiceCount,
          Due_Months: pb.dueMonths,
          Oldest_Pending_Date: pb.oldestPendingDate,
          Last_Payment_Date: pb.lastPaymentDate,
          Last_Invoice_Period: (lastInvoicePeriodByPurpose[pb.purpose.toLowerCase()] && lastInvoicePeriodByPurpose[pb.purpose.toLowerCase()].to) || "",
          Last_Invoice_Period_From: (lastInvoicePeriodByPurpose[pb.purpose.toLowerCase()] && lastInvoicePeriodByPurpose[pb.purpose.toLowerCase()].from) || "",
          Last_Invoice_Period_To: (lastInvoicePeriodByPurpose[pb.purpose.toLowerCase()] && lastInvoicePeriodByPurpose[pb.purpose.toLowerCase()].to) || "",
          Total_Billed: pb.totalBilled,
          Total_Paid: pb.totalPaid,
          Outstanding: pb.outstanding,
          Data_Link_Status: g.Data_Link_Status
        });
      });
    }

    return {
      Ownership_ID: g.Ownership_ID,
      PropertyID: g.PropertyID,
      Flat_No: g.Flat_No,
      Floor_No: g.Floor_No,
      OwnerID: g.OwnerID,
      Owner_Name: g.Owner_Name,
      Ownership_Start_Date: g.Ownership_Start_Date,
      Ownership_End_Date: g.Ownership_End_Date,
      Ownership_Status: g.Ownership_Status,
      Purposes: purposeBreakdown.map(pb => pb.purpose),
      Purpose_Breakdown: purposeBreakdown,
      Invoice_Count: g.Invoice_Count,
      Pending_Invoice_Count: pendingInvoiceCount,
      Due_Months: dueMonths,
      Oldest_Pending_Date: oldestPendingDate,
      Last_Payment_Date: combinedLastPaymentDate,
      Total_Billed: g.Total_Billed,
      Total_Paid: totalPaid,
      Outstanding: outstanding,
      Data_Link_Status: g.Data_Link_Status
    };
  });

  const validation = validateOwnershipBalanceEquations_(allEvaluatedRows);

  const data = allEvaluatedRows
    .filter(x => x.Outstanding > 0)
    .sort((a, b) => {
      const fA = a.Floor_No === "" || a.Floor_No === null || a.Floor_No === undefined ? Number.MAX_SAFE_INTEGER : Number(a.Floor_No);
      const fB = b.Floor_No === "" || b.Floor_No === null || b.Floor_No === undefined ? Number.MAX_SAFE_INTEGER : Number(b.Floor_No);
      const rankA = isFinite(fA) ? fA : (Number.MAX_SAFE_INTEGER - 1);
      const rankB = isFinite(fB) ? fB : (Number.MAX_SAFE_INTEGER - 1);
      if (rankA !== rankB) return rankA - rankB;
      return String(a.Flat_No || a.PropertyID || "").localeCompare(String(b.Flat_No || b.PropertyID || ""), undefined, { numeric: true, sensitivity: "base" });
    });

  const floorMap = {};
  data.forEach(r => {
    const fk = r.Floor_No === "" || r.Floor_No === null || r.Floor_No === undefined ? "__UNASSIGNED__" : String(r.Floor_No);
    if (!floorMap[fk]) {
      floorMap[fk] = {
        Floor_No: r.Floor_No,
        Ownership_Count: 0,
        Total_Billed: 0,
        Total_Paid: 0,
        Outstanding: 0
      };
    }
    floorMap[fk].Ownership_Count++;
    floorMap[fk].Total_Billed = fundMoney_(floorMap[fk].Total_Billed + r.Total_Billed);
    floorMap[fk].Total_Paid = fundMoney_(floorMap[fk].Total_Paid + r.Total_Paid);
    floorMap[fk].Outstanding = fundMoney_(floorMap[fk].Outstanding + r.Outstanding);
  });

  const purposeGroupMap = {};
  purposeRows.forEach(r => {
    const label = normPurpose_(r.Purpose);
    const pk = label.toLowerCase();
    if (!purposeGroupMap[pk]) {
      purposeGroupMap[pk] = {
        purposeKey: pk,
        purposeLabel: label,
        ownershipCount: 0,
        invoiceCount: 0,
        pendingInvoiceCount: 0,
        totalBilled: 0,
        totalPaid: 0,
        totalOutstanding: 0,
        lastInvoicePeriod: (lastInvoicePeriodByPurpose[pk] && lastInvoicePeriodByPurpose[pk].to) || "",
        lastInvoicePeriodFrom: (lastInvoicePeriodByPurpose[pk] && lastInvoicePeriodByPurpose[pk].from) || "",
        lastInvoicePeriodTo: (lastInvoicePeriodByPurpose[pk] && lastInvoicePeriodByPurpose[pk].to) || ""
      };
    }
    purposeGroupMap[pk].ownershipCount++;
    purposeGroupMap[pk].invoiceCount += Number(r.Invoice_Count || 0);
    purposeGroupMap[pk].pendingInvoiceCount += Number(r.Pending_Invoice_Count || 0);
    purposeGroupMap[pk].totalBilled = fundMoney_(purposeGroupMap[pk].totalBilled + r.Total_Billed);
    purposeGroupMap[pk].totalPaid = fundMoney_(purposeGroupMap[pk].totalPaid + r.Total_Paid);
    purposeGroupMap[pk].totalOutstanding = fundMoney_(purposeGroupMap[pk].totalOutstanding + r.Outstanding);
    const rowTo = extractBillPeriodMonthKey_(r.Last_Invoice_Period_To || r.Last_Invoice_Period);
    const rowFrom = extractBillPeriodMonthKey_(r.Last_Invoice_Period_From) || rowTo;
    if (
      rowTo &&
      (!purposeGroupMap[pk].lastInvoicePeriodTo ||
        rowTo > purposeGroupMap[pk].lastInvoicePeriodTo ||
        (rowTo === purposeGroupMap[pk].lastInvoicePeriodTo && rowFrom > purposeGroupMap[pk].lastInvoicePeriodFrom))
    ) {
      purposeGroupMap[pk].lastInvoicePeriod = rowTo;
      purposeGroupMap[pk].lastInvoicePeriodTo = rowTo;
      purposeGroupMap[pk].lastInvoicePeriodFrom = rowFrom;
    }
  });
  const byPurpose = Object.values(purposeGroupMap).sort((a, b) => {
    if (b.totalOutstanding !== a.totalOutstanding) return b.totalOutstanding - a.totalOutstanding;
    return a.purposeLabel.localeCompare(b.purposeLabel, undefined, { sensitivity: "base" });
  });

  const totalOutstanding = fundMoney_(data.reduce((sum, x) => sum + x.Outstanding, 0));
  return {
    data,
    purposeRows,
    byPurpose,
    byFloor: Object.values(floorMap),
    validation,
    summary: {
      ownershipCount: data.length,
      purposeCount: byPurpose.length,
      totalOutstanding,
      unlinkedInvoiceCount,
      validationValid: validation.valid,
      validationDiscrepancies: validation.discrepancyCount
    }
  };
}

/**
 * Ownership-wise Statement builder:
 * Includes ALL ownership records & owners (outstanding > 0, zero balance, advance balance, no invoices).
 * Respects Ownership_ID separation, optional fyStartDate/fyEndDate & asOfDate, and ignores Draft/Pending/Cancelled invoices,
 * non-Confirmed receipts, and Void/legacy UNALLOCATED_ADVANCE allocations.
 */
function buildOwnershipStatementRows_(invoiceRows, ownershipRows, propertyRows, ownerRows, receiptRows, billRows, rateRows, opts) {
  const options = opts || {};
  const fyStart = fundDateKey_(options.fyStartDate || "");
  const fyEnd = fundDateKey_(options.fyEndDate || "");
  const asOf = fundDateKey_(options.asOfDate || "");
  const hasFyBounds = Boolean(fyStart && fyEnd);

  function normName_(v) {
    return String(v || "").trim().replace(/\s+/g, " ").toLowerCase();
  }
  function normPurpose_(v) {
    const s = String(v || "").trim().replace(/\s+/g, " ");
    return s || "General / Unspecified";
  }
  function inScope_(dateKey, enforceFy) {
    if (asOf && dateKey && dateKey > asOf) return false;
    if (enforceFy && hasFyBounds) {
      if (!dateKey) return false;
      if (dateKey < fyStart || dateKey > fyEnd) return false;
    }
    return true;
  }

  const ownershipByIdUpper = {};
  (ownershipRows || []).forEach(x => {
    const id = String(x.Ownership_ID || x.OwnershipID || "").trim();
    if (id) ownershipByIdUpper[id.toUpperCase()] = x;
  });
  const propertyByIdUpper = {};
  const flatToPropIdsUpper = {};
  (propertyRows || []).forEach(x => {
    const id = String(x.PropertyID || x.Property_ID || "").trim();
    if (id) propertyByIdUpper[id.toUpperCase()] = x;
    const flat = String(x.Flat_No || x["Flat No."] || "").trim().toLowerCase();
    if (id && flat) {
      if (!flatToPropIdsUpper[flat]) flatToPropIdsUpper[flat] = {};
      flatToPropIdsUpper[flat][id] = true;
    }
  });
  function resolveCanonicalPropertyId_(rawProp) {
    const trimmed = String(rawProp || "").trim();
    if (!trimmed) return "";
    if (propertyByIdUpper[trimmed.toUpperCase()]) {
      const matched = propertyByIdUpper[trimmed.toUpperCase()];
      return String(matched.PropertyID || matched.Property_ID || trimmed).trim();
    }
    const candMap = flatToPropIdsUpper[trimmed.toLowerCase()];
    const candKeys = candMap ? Object.keys(candMap) : [];
    if (candKeys.length === 1) return candKeys[0];
    return trimmed;
  }
  const ownerByIdUpper = {};
  (ownerRows || []).forEach(x => {
    const id = String(x.OwnerID || x.Owner_ID || "").trim();
    if (id) ownerByIdUpper[id.toUpperCase()] = x;
  });
  const rateByIdUpper = {};
  (rateRows || []).forEach(x => {
    const id = String(x.RateID || x.Rate_ID || "").trim();
    if (id) rateByIdUpper[id.toUpperCase()] = x;
  });

  const keyByUpperKey = {};
  const keysByPropertyAndOwnerUpper = {};
  const keysByPropertyUpper = {};
  const representedOwnerIdsUpper = {};
  const grouped = {};

  function registerPropOwner_(propertyId, ownerId, key) {
    if (ownerId) representedOwnerIdsUpper[ownerId.toUpperCase()] = true;
    if (propertyId) {
      const pKey = propertyId.toUpperCase();
      if (!keysByPropertyUpper[pKey]) keysByPropertyUpper[pKey] = {};
      keysByPropertyUpper[pKey][key] = true;
    }
    if (propertyId && ownerId) {
      const poKey = propertyId.toUpperCase() + "::" + ownerId.toUpperCase();
      if (!keysByPropertyAndOwnerUpper[poKey]) keysByPropertyAndOwnerUpper[poKey] = {};
      keysByPropertyAndOwnerUpper[poKey][key] = true;
    }
  }

  function ensureEntry_(cfg) {
    const key = cfg.key;
    keyByUpperKey[key.toUpperCase()] = key;
    const property = cfg.propertyId ? (propertyByIdUpper[cfg.propertyId.toUpperCase()] || {}) : {};
    const owner = cfg.ownerId ? (ownerByIdUpper[cfg.ownerId.toUpperCase()] || {}) : {};
    const history = cfg.history || {};
    const resolvedOwnerName = String(cfg.ownerName || owner.Owner_Name || "").trim();
    const resolvedFlat = String(cfg.flatNo || property.Flat_No || property["Flat No."] || "").trim();
    const floorRaw = (cfg.floorNo !== undefined && cfg.floorNo !== null && String(cfg.floorNo).trim() !== "")
      ? cfg.floorNo
      : (property.Floor_No !== undefined && property.Floor_No !== ""
        ? property.Floor_No
        : (property["Floor No."] !== undefined && property["Floor No."] !== ""
          ? property["Floor No."]
          : (property["Floor No"] !== undefined && property["Floor No"] !== ""
            ? property["Floor No"]
            : (history.Floor_No !== undefined ? history.Floor_No : ""))));

    registerPropOwner_(cfg.propertyId, cfg.ownerId, key);

    if (!grouped[key]) {
      grouped[key] = {
        Ownership_ID: cfg.ownershipId || "Not linked",
        PropertyID: cfg.propertyId || "",
        Flat_No: resolvedFlat,
        Floor_No: floorRaw === null || floorRaw === undefined ? "" : floorRaw,
        OwnerID: cfg.ownerId || "",
        Owner_Name: resolvedOwnerName,
        Ownership_Start_Date: history.Ownership_Start_Date || "",
        Ownership_End_Date: history.Ownership_End_Date || "",
        Ownership_Status: history.Ownership_Status || (cfg.ownershipId ? "Current" : "Unlinked"),
        Invoice_Count: 0,
        Total_Billed: 0,
        Total_Received: 0,
        Total_Paid: 0,
        Outstanding: 0,
        Advance_Balance: 0,
        Data_Link_Status: cfg.linkStatus || (cfg.ownershipId && history.Ownership_ID ? "Linked" : "Needs review"),
        _hasOwnershipId: Boolean(cfg.ownershipId),
        _invoices: [],
        _confirmedReceipts: []
      };
    } else {
      if (grouped[key].Floor_No === "" && floorRaw !== "" && floorRaw !== null && floorRaw !== undefined) {
        grouped[key].Floor_No = floorRaw;
      }
      if (!grouped[key].Flat_No && resolvedFlat) grouped[key].Flat_No = resolvedFlat;
      if (!grouped[key].OwnerID && cfg.ownerId) grouped[key].OwnerID = cfg.ownerId;
      if (!grouped[key].Owner_Name && resolvedOwnerName) grouped[key].Owner_Name = resolvedOwnerName;
      if (!grouped[key].PropertyID && cfg.propertyId) grouped[key].PropertyID = cfg.propertyId;
    }
    return grouped[key];
  }

  // 1. Seed all Ownership History records
  (ownershipRows || []).forEach(hist => {
    const ownershipId = String(hist.Ownership_ID || hist.OwnershipID || "").trim();
    const propertyId = resolveCanonicalPropertyId_(String(hist.PropertyID || hist.Property_ID || "").trim());
    const ownerId = String(hist.OwnerID || hist.Owner_ID || "").trim();
    const key = ownershipId || ("UNLINKED:" + propertyId + ":" + ownerId);
    ensureEntry_({
      key,
      ownershipId,
      propertyId,
      ownerId,
      history: hist,
      linkStatus: ownershipId ? "Linked" : "Needs review"
    });
  });

  // 2. Issued invoices in period
  const excludedStatuses = { cancelled: true, canceled: true, draft: true, pending_approval: true, "pending approval": true };
  const issuedInvoiceByIdUpper = {};
  const issuedInvoicesByNumberUpper = {};
  const excludedOrOutOfScopeInvoiceByIdUpper = {};
  const excludedOrOutOfScopeInvoiceByNumberUpper = {};

  (invoiceRows || []).forEach(inv => {
    const invId = cleanAllocInvoiceRef_(inv.InvoiceID || inv.Invoice_ID);
    const invNum = cleanAllocInvoiceRef_(inv.Invoice_Number || inv.Invoice_No);
    const statusRaw = String(inv.Invoice_Status || "").trim().toLowerCase();
    const invDate =
      fundDateKey_(inv.Billing_Date) ||
      fundDateKey_(inv.Bill_Period_From) ||
      fundDateKey_(inv.Due_Date) ||
      fundDateKey_(inv.Created_At);
    if (excludedStatuses[statusRaw] || !inScope_(invDate, true)) {
      if (invId) excludedOrOutOfScopeInvoiceByIdUpper[invId.toUpperCase()] = true;
      if (invNum) excludedOrOutOfScopeInvoiceByNumberUpper[invNum.toUpperCase()] = true;
      return;
    }

    const rawOwnershipId = String(inv.Ownership_ID || inv.OwnershipID || "").trim();
    const history = rawOwnershipId ? (ownershipByIdUpper[rawOwnershipId.toUpperCase()] || {}) : {};
    const ownershipId = String(history.Ownership_ID || rawOwnershipId).trim();
    const propertyId = resolveCanonicalPropertyId_(String(inv.PropertyID || inv.Property_ID || history.PropertyID || "").trim());
    const ownerId = String(inv.OwnerID || inv.Owner_ID || history.OwnerID || "").trim();
    const key = ownershipId || ("UNLINKED:" + propertyId + ":" + ownerId);

    const entry = ensureEntry_({
      key,
      ownershipId,
      propertyId,
      ownerId,
      flatNo: String(inv.Flat_Number || inv.Flat_No || ""),
      floorNo: inv.Floor_No,
      ownerName: String(inv.Owner_Name || "").trim(),
      history
    });

    const meta = {
      key,
      invId,
      invNum,
      ownershipId,
      propertyId,
      ownerId,
      ownerName: entry.Owner_Name
    };
    if (invId) issuedInvoiceByIdUpper[invId.toUpperCase()] = meta;
    if (invNum) {
      const numKey = invNum.toUpperCase();
      if (!issuedInvoicesByNumberUpper[numKey]) issuedInvoicesByNumberUpper[numKey] = [];
      issuedInvoicesByNumberUpper[numKey].push(meta);
    }

    const net = Math.max(0, fundMoney_(inv.Net_Charge_Amount));
    const billPeriodMonth = extractBillPeriodMonthKey_(inv.Bill_Period_From);
    const rateId = String(inv.RateID || inv.Rate_ID || "").trim();
    const rateObj = rateId ? (rateByIdUpper[rateId.toUpperCase()] || null) : null;
    const purpose = normPurpose_(inv.Purpose || (rateObj && rateObj.Purpose));

    entry.Invoice_Count++;
    entry.Total_Billed = fundMoney_(entry.Total_Billed + net);
    entry._invoices.push({ invId, invNum, net, refDate: invDate, billPeriodMonth, purpose });
  });

  // 3. Receipts (track status & date; Confirmed receipts in scope accumulate Total_Received)
  const allReceiptMetaByTxnUpper = {};
  const allReceiptMetaByReceiptNoUpper = {};
  function upsertStmtReceipt_(map, key, meta) {
    if (!key) return;
    const existing = map[key];
    if (!existing || existing.status !== "confirmed" || meta.status === "confirmed") {
      map[key] = meta;
    }
  }
  const seenConfirmedTxnUpper = {};

  (receiptRows || []).forEach(r => {
    const txnIdUpper = String(r.Transaction_ID || r.TransactionID || r.Txn_ID || "").trim().toUpperCase();
    const recNoUpper = String(r.Receipt_Number || r.Receipt_No || r.ReceiptNo || "").trim().toUpperCase();
    const status = String(r.Receipt_Status || r.Status || "").trim().toLowerCase();
    const recDate = fundDateKey_(r.Date_Of_Received) || fundDateKey_(r.Created_At);
    const rawOwnershipId = String(r.Ownership_ID || r.OwnershipID || "").trim();
    const history = rawOwnershipId ? (ownershipByIdUpper[rawOwnershipId.toUpperCase()] || {}) : {};
    const ownershipId = String(history.Ownership_ID || rawOwnershipId).trim();
    const propertyId = resolveCanonicalPropertyId_(String(r.PropertyID || r.Property_ID || history.PropertyID || "").trim());
    const ownerId = String(r.OwnerID || r.Owner_ID || history.OwnerID || "").trim();
    const ownerName = String(r.Owner_Name || "").trim();
    const receivedAmount = Math.max(0, fundMoney_(r.Received_Amount));

    const recMeta = {
      status,
      recDate,
      ownerId,
      ownerName,
      ownershipId,
      propertyId,
      receivedAmount
    };
    upsertStmtReceipt_(allReceiptMetaByTxnUpper, txnIdUpper, recMeta);
    upsertStmtReceipt_(allReceiptMetaByReceiptNoUpper, recNoUpper, recMeta);

    if (status !== "confirmed") return;
    if (!inScope_(recDate, true)) return;
    if (txnIdUpper) {
      if (seenConfirmedTxnUpper[txnIdUpper]) return;
      seenConfirmedTxnUpper[txnIdUpper] = true;
    }

    let resolvedKey = "";
    if (ownershipId) {
      resolvedKey = keyByUpperKey[ownershipId.toUpperCase()] || ownershipId;
    } else if (propertyId && ownerId) {
      const candMap = keysByPropertyAndOwnerUpper[propertyId.toUpperCase() + "::" + ownerId.toUpperCase()];
      const candKeys = candMap ? Object.keys(candMap) : [];
      if (candKeys.length === 1) {
        resolvedKey = candKeys[0];
      } else {
        resolvedKey = "UNLINKED:" + propertyId + ":" + ownerId;
      }
    } else {
      resolvedKey = "UNLINKED:" + propertyId + ":" + (ownerId || ownerName || txnIdUpper);
    }

    const entry = ensureEntry_({
      key: resolvedKey,
      ownershipId,
      propertyId,
      ownerId,
      flatNo: String(r.Flat_No || r.Flat_Number || ""),
      ownerName,
      history
    });

    entry.Total_Received = fundMoney_(entry.Total_Received + receivedAmount);
    if (txnIdUpper) {
      entry._confirmedReceipts.push({ txnIdUpper, receivedAmount });
    }
  });

  // 4. Include any Owner Master record with no Ownership History, Invoice, or Receipt
  (ownerRows || []).forEach(o => {
    const ownerId = String(o.OwnerID || o.Owner_ID || "").trim();
    if (!ownerId || representedOwnerIdsUpper[ownerId.toUpperCase()]) return;
    const key = "NO-OWNERSHIP:" + ownerId;
    const entry = ensureEntry_({
      key,
      ownershipId: "",
      propertyId: "",
      ownerId,
      ownerName: String(o.Owner_Name || "").trim(),
      linkStatus: "No ownership record"
    });
    entry.Ownership_Status = String(o.Owner_Status || "Active");
  });

  function pickBestStmtInvoiceByNumber_(candidates, rowOwnershipId, rowPropId, rowOwnerId) {
    if (!candidates || candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    if (rowOwnershipId) {
      const byOwn = candidates.find(c => c.ownershipId && c.ownershipId.toUpperCase() === rowOwnershipId.toUpperCase());
      if (byOwn) return byOwn;
    }
    if (rowPropId && rowOwnerId) {
      const byPropOwner = candidates.find(c =>
        c.propertyId.toUpperCase() === rowPropId.toUpperCase() &&
        c.ownerId.toUpperCase() === rowOwnerId.toUpperCase()
      );
      if (byPropOwner) return byPropOwner;
    }
    if (rowPropId) {
      const byProp = candidates.find(c => c.propertyId.toUpperCase() === rowPropId.toUpperCase());
      if (byProp) return byProp;
    }
    return candidates[0];
  }

  // 5. Valid Bill Wise Details allocations
  const allocatedByOwnership = {};
  const allocatedByInvoiceKey = {};
  const unassignedAllocatedByOwnership = {};
  const allocatedByReceiptTxnUpper = {};

  (billRows || []).forEach(b => {
    if (isExcludedAllocationRow_(b)) return;

    const txnIdUpper = String(b.Transaction_ID || b.TransactionID || b.Txn_ID || b.Receipt_Transaction_ID || "").trim().toUpperCase();
    const recInfo = txnIdUpper
      ? (allReceiptMetaByTxnUpper[txnIdUpper] || allReceiptMetaByReceiptNoUpper[txnIdUpper] || null)
      : null;
    if (recInfo && recInfo.status !== "confirmed") return;

    const allocDate = fundDateKey_(b.Allocation_Date) || fundDateKey_(b.Created_At);
    if (asOf && allocDate && allocDate > asOf) return;
    if (asOf && recInfo && recInfo.recDate && recInfo.recDate > asOf) return;

    const amtVal = b.Allocated_Amount !== undefined && b.Allocated_Amount !== ""
      ? b.Allocated_Amount
      : (b.Allocation_Amount !== undefined && b.Allocation_Amount !== ""
        ? b.Allocation_Amount
        : (b.Allocated_Amt !== undefined && b.Allocated_Amt !== "" ? b.Allocated_Amt : b.Allocation_Amt));
    const allocatedAmt = Math.max(0, fundMoney_(amtVal));
    if (allocatedAmt <= 0) return;

    const rowInvId = cleanAllocInvoiceRef_(b.InvoiceID || b.Invoice_ID);
    const rowInvNum = cleanAllocInvoiceRef_(b.Invoice_Number || b.Invoice_No);
    const rowOwnershipId = String(b.Ownership_ID || b.OwnershipID || "").trim() || (recInfo ? recInfo.ownershipId : "");
    const rowPropId = resolveCanonicalPropertyId_(String(b.PropertyID || b.Property_ID || "").trim() || (recInfo ? recInfo.propertyId : ""));
    const rowOwnerId = String(b.OwnerID || b.Owner_ID || "").trim() || (recInfo ? recInfo.ownerId : "");
    const resolvedRowOwner = rowOwnerId ? (ownerByIdUpper[rowOwnerId.toUpperCase()] || {}) : {};
    const rowOwnerName = String(b.Owner_Name || "").trim() || (recInfo ? recInfo.ownerName : "") || String(resolvedRowOwner.Owner_Name || "").trim();

    if (txnIdUpper) {
      allocatedByReceiptTxnUpper[txnIdUpper] = fundMoney_((allocatedByReceiptTxnUpper[txnIdUpper] || 0) + allocatedAmt);
    }

    let resolvedKey = "";
    const matchedInv =
      (rowInvId ? issuedInvoiceByIdUpper[rowInvId.toUpperCase()] : null) ||
      (rowInvNum ? pickBestStmtInvoiceByNumber_(issuedInvoicesByNumberUpper[rowInvNum.toUpperCase()], rowOwnershipId, rowPropId, rowOwnerId) : null) ||
      (rowInvId ? pickBestStmtInvoiceByNumber_(issuedInvoicesByNumberUpper[rowInvId.toUpperCase()], rowOwnershipId, rowPropId, rowOwnerId) : null) ||
      (rowInvNum ? issuedInvoiceByIdUpper[rowInvNum.toUpperCase()] : null);

    if ((rowInvId || rowInvNum) && !matchedInv) {
      const refsExcludedOrOutOfScope =
        (rowInvId && (excludedOrOutOfScopeInvoiceByIdUpper[rowInvId.toUpperCase()] || excludedOrOutOfScopeInvoiceByNumberUpper[rowInvId.toUpperCase()])) ||
        (rowInvNum && (excludedOrOutOfScopeInvoiceByNumberUpper[rowInvNum.toUpperCase()] || excludedOrOutOfScopeInvoiceByIdUpper[rowInvNum.toUpperCase()]));
      if (refsExcludedOrOutOfScope) return;
    }

    if (matchedInv) {
      const entry = grouped[matchedInv.key];
      const targetOwnerId = matchedInv.ownerId || String((entry && entry.OwnerID) || "").trim();
      const targetOwnerMaster = targetOwnerId ? (ownerByIdUpper[targetOwnerId.toUpperCase()] || {}) : {};
      const targetOwnerName = matchedInv.ownerName || String((entry && entry.Owner_Name) || targetOwnerMaster.Owner_Name || "").trim();
      const matchedOwnershipPair = Boolean(
        rowOwnershipId && matchedInv.ownershipId && rowOwnershipId.toUpperCase() === matchedInv.ownershipId.toUpperCase()
      );

      if (rowOwnerId && targetOwnerId && rowOwnerId.toUpperCase() !== targetOwnerId.toUpperCase()) return;
      if (!matchedOwnershipPair && (!rowOwnerId || !targetOwnerId) && rowOwnerName && targetOwnerName && normName_(rowOwnerName) !== normName_(targetOwnerName)) return;
      if (rowOwnershipId && matchedInv.ownershipId && rowOwnershipId.toUpperCase() !== matchedInv.ownershipId.toUpperCase()) return;
      if (rowPropId && matchedInv.propertyId && rowPropId.toUpperCase() !== matchedInv.propertyId.toUpperCase()) return;
      resolvedKey = matchedInv.key;
      const invAllocKey = matchedInv.invId
        ? ("ID:" + matchedInv.invId.toUpperCase())
        : (matchedInv.invNum ? ("NUM:" + matchedInv.invNum.toUpperCase()) : "");
      if (invAllocKey) {
        allocatedByInvoiceKey[invAllocKey] = fundMoney_((allocatedByInvoiceKey[invAllocKey] || 0) + allocatedAmt);
      }
    } else {
      if (hasFyBounds && allocDate && (allocDate < fyStart || allocDate > fyEnd)) return;
      if (rowOwnershipId) {
        resolvedKey = keyByUpperKey[rowOwnershipId.toUpperCase()] || "";
      } else if (rowPropId && rowOwnerId) {
        const unlinkedKey = keyByUpperKey[("UNLINKED:" + rowPropId + ":" + rowOwnerId).toUpperCase()];
        if (unlinkedKey) {
          resolvedKey = unlinkedKey;
        } else {
          const candMap = keysByPropertyAndOwnerUpper[rowPropId.toUpperCase() + "::" + rowOwnerId.toUpperCase()];
          const candKeys = candMap ? Object.keys(candMap) : [];
          if (candKeys.length === 1) resolvedKey = candKeys[0];
        }
      } else if (rowPropId && rowOwnerName) {
        const propCandMap = keysByPropertyUpper[rowPropId.toUpperCase()];
        if (propCandMap) {
          const nameMatches = Object.keys(propCandMap).filter(k => {
            const g = grouped[k];
            return g && normName_(g.Owner_Name) === normName_(rowOwnerName);
          });
          if (nameMatches.length === 1) resolvedKey = nameMatches[0];
        }
      } else if (rowPropId) {
        const propCandMap = keysByPropertyUpper[rowPropId.toUpperCase()];
        const propCands = propCandMap ? Object.keys(propCandMap) : [];
        if (propCands.length === 1) resolvedKey = propCands[0];
      }
      if (!resolvedKey || !grouped[resolvedKey]) return;

      const entry = grouped[resolvedKey];
      const targetOwnerId = String(entry.OwnerID || "").trim();
      const targetOwnerName = String(entry.Owner_Name || "").trim();
      const matchedOwnershipPair = Boolean(
        rowOwnershipId && entry._hasOwnershipId && rowOwnershipId.toUpperCase() === String(entry.Ownership_ID || "").trim().toUpperCase()
      );
      if (rowOwnerId && targetOwnerId && rowOwnerId.toUpperCase() !== targetOwnerId.toUpperCase()) return;
      if (!matchedOwnershipPair && (!rowOwnerId || !targetOwnerId) && rowOwnerName && targetOwnerName && normName_(rowOwnerName) !== normName_(targetOwnerName)) return;
      if (rowPropId && entry.PropertyID && rowPropId.toUpperCase() !== String(entry.PropertyID).trim().toUpperCase()) return;
      unassignedAllocatedByOwnership[resolvedKey] = fundMoney_((unassignedAllocatedByOwnership[resolvedKey] || 0) + allocatedAmt);
    }

    allocatedByOwnership[resolvedKey] = fundMoney_((allocatedByOwnership[resolvedKey] || 0) + allocatedAmt);
  });

  // 6. Build ALL rows without filtering out zero-balance or advance-balance owners
  let unlinkedInvoiceCount = 0;
  let outstandingOwnersCount = 0;
  let zeroBalanceOwnersCount = 0;
  let advanceBalanceOwnersCount = 0;

  const data = Object.keys(grouped).map(key => {
    const g = grouped[key];
    const totalPaid = fundMoney_(Math.max(0, allocatedByOwnership[key] || 0));
    const outstanding = Math.max(0, fundMoney_(g.Total_Billed - totalPaid));
    if (!g._hasOwnershipId && g.Invoice_Count > 0) unlinkedInvoiceCount += g.Invoice_Count;

    let advanceBalance = 0;
    if (g._confirmedReceipts.length > 0) {
      advanceBalance = fundMoney_(g._confirmedReceipts.reduce((sum, rec) => {
        const used = allocatedByReceiptTxnUpper[rec.txnIdUpper] || 0;
        return sum + Math.max(0, fundMoney_(rec.receivedAmount - used));
      }, 0));
    } else if (g.Total_Received > 0) {
      advanceBalance = fundMoney_(Math.max(0, g.Total_Received - totalPaid));
    }

    const sortedInvs = (g._invoices || []).slice().sort((a, b) => {
      if (a.refDate && b.refDate) return a.refDate.localeCompare(b.refDate);
      if (a.refDate) return -1;
      if (b.refDate) return 1;
      return 0;
    });
    let remainingUnassigned = unassignedAllocatedByOwnership[key] || 0;
    const remainingByInvKey = {};
    const invoiceOutcomes = [];

    sortedInvs.forEach(invItem => {
      const invAllocKey = invItem.invId
        ? ("ID:" + invItem.invId.toUpperCase())
        : (invItem.invNum ? ("NUM:" + invItem.invNum.toUpperCase()) : "");
      if (invAllocKey && !Object.prototype.hasOwnProperty.call(remainingByInvKey, invAllocKey)) {
        remainingByInvKey[invAllocKey] = allocatedByInvoiceKey[invAllocKey] || 0;
      }
      const availAlloc = invAllocKey ? (remainingByInvKey[invAllocKey] || 0) : 0;
      const appliedDirect = Math.min(invItem.net, availAlloc);
      if (invAllocKey) remainingByInvKey[invAllocKey] = fundMoney_(availAlloc - appliedDirect);
      let invDue = Math.max(0, fundMoney_(invItem.net - appliedDirect));
      if (invDue > 0 && remainingUnassigned > 0) {
        const appliedUnassigned = Math.min(invDue, remainingUnassigned);
        invDue = fundMoney_(invDue - appliedUnassigned);
        remainingUnassigned = fundMoney_(remainingUnassigned - appliedUnassigned);
      }
      invoiceOutcomes.push({
        due: invDue,
        refDate: invItem.refDate,
        billPeriodMonth: invItem.billPeriodMonth,
        purpose: invItem.purpose
      });
    });

    const outcomeDueSum = fundMoney_(invoiceOutcomes.reduce((s, it) => s + it.due, 0));
    let residualCredit = Math.max(0, fundMoney_(outcomeDueSum - outstanding));
    if (residualCredit > 0) {
      invoiceOutcomes.forEach(it => {
        if (it.due > 0 && residualCredit > 0) {
          const absorb = Math.min(it.due, residualCredit);
          it.due = fundMoney_(it.due - absorb);
          residualCredit = fundMoney_(residualCredit - absorb);
        }
      });
    }

    let pendingInvoiceCount = 0;
    let oldestPendingDate = "";
    const dueMonthKeys = {};
    const purposesMap = {};
    invoiceOutcomes.forEach(it => {
      if (it.purpose) purposesMap[it.purpose] = true;
      if (it.due > 0) {
        pendingInvoiceCount++;
        if (it.refDate && (!oldestPendingDate || it.refDate < oldestPendingDate)) {
          oldestPendingDate = it.refDate;
        }
        if (it.billPeriodMonth) dueMonthKeys[it.billPeriodMonth] = true;
      }
    });

    let balanceStatus = "Zero Balance";
    if (outstanding > 0 && advanceBalance > 0) {
      balanceStatus = "Outstanding & Advance";
    } else if (outstanding > 0) {
      balanceStatus = "Outstanding";
    } else if (advanceBalance > 0) {
      balanceStatus = "Advance";
    }

    if (outstanding > 0) outstandingOwnersCount++;
    if (outstanding === 0 && advanceBalance === 0) zeroBalanceOwnersCount++;
    if (advanceBalance > 0) advanceBalanceOwnersCount++;

    return {
      Ownership_ID: g.Ownership_ID,
      PropertyID: g.PropertyID,
      Flat_No: g.Flat_No,
      Floor_No: g.Floor_No,
      OwnerID: g.OwnerID,
      Owner_Name: g.Owner_Name,
      Ownership_Start_Date: g.Ownership_Start_Date,
      Ownership_End_Date: g.Ownership_End_Date,
      Ownership_Status: g.Ownership_Status,
      Purposes: Object.keys(purposesMap),
      Invoice_Count: g.Invoice_Count,
      Pending_Invoice_Count: pendingInvoiceCount,
      Due_Months: Object.keys(dueMonthKeys).length,
      Oldest_Pending_Date: oldestPendingDate,
      Total_Billed: g.Total_Billed,
      Total_Received: g.Total_Received,
      Total_Paid: totalPaid,
      Outstanding: outstanding,
      Advance_Balance: advanceBalance,
      Balance_Status: balanceStatus,
      Data_Link_Status: g.Data_Link_Status
    };
  }).sort((a, b) => {
    const fA = a.Floor_No === "" || a.Floor_No === null || a.Floor_No === undefined ? Number.MAX_SAFE_INTEGER : Number(a.Floor_No);
    const fB = b.Floor_No === "" || b.Floor_No === null || b.Floor_No === undefined ? Number.MAX_SAFE_INTEGER : Number(b.Floor_No);
    const rankA = isFinite(fA) ? fA : (Number.MAX_SAFE_INTEGER - 1);
    const rankB = isFinite(fB) ? fB : (Number.MAX_SAFE_INTEGER - 1);
    if (rankA !== rankB) return rankA - rankB;
    const flatCmp = String(a.Flat_No || a.PropertyID || "").localeCompare(String(b.Flat_No || b.PropertyID || ""), undefined, { numeric: true, sensitivity: "base" });
    if (flatCmp !== 0) return flatCmp;
    const startCmp = fundDateKey_(a.Ownership_Start_Date).localeCompare(fundDateKey_(b.Ownership_Start_Date));
    if (startCmp !== 0) return startCmp;
    return String(a.Ownership_ID || "").localeCompare(String(b.Ownership_ID || ""));
  });

  const validation = validateOwnershipBalanceEquations_(data);
  const totalBilled = fundMoney_(data.reduce((s, x) => s + x.Total_Billed, 0));
  const totalReceived = fundMoney_(data.reduce((s, x) => s + x.Total_Received, 0));
  const totalAllocatedPaid = fundMoney_(data.reduce((s, x) => s + x.Total_Paid, 0));
  const totalOutstanding = fundMoney_(data.reduce((s, x) => s + x.Outstanding, 0));
  const totalAdvanceBalance = fundMoney_(data.reduce((s, x) => s + x.Advance_Balance, 0));

  return {
    data,
    validation,
    summary: {
      ownershipCount: data.length,
      outstandingOwnersCount,
      zeroBalanceOwnersCount,
      advanceBalanceOwnersCount,
      totalBilled,
      totalReceived,
      totalAllocatedPaid,
      totalOutstanding,
      totalAdvanceBalance,
      unlinkedInvoiceCount,
      validationValid: validation.valid,
      validationDiscrepancies: validation.discrepancyCount
    }
  };
}


const FUND_BALANCE_HEADERS_ = [
  "Balance_ID","FY_ID","FY_Name","Balance_Type","Bank_Account_ID","Account_Display_Name",
  "Opening_Balance","Total_Fund_Received","Total_Fund_Utilized","Other_Adjustment","Closing_Balance",
  "Actual_Closing_Balance","Reconciliation_Difference","Reconciliation_Status","Finalization_Status",
  "Prepared_By","Prepared_At","Reviewed_By","Reviewed_At","Finalized_By","Finalized_At","Remarks"
];
function fundBalanceSheet_(ss) {
  let sh=ss.getSheetByName("Fund Balance Register");
  if(!sh){sh=ss.insertSheet("Fund Balance Register");sh.getRange(1,1,1,FUND_BALANCE_HEADERS_.length).setValues([FUND_BALANCE_HEADERS_]);}
  else ensureHeaders_(sh,FUND_BALANCE_HEADERS_);
  return sh;
}
function clearFundBalanceCache_(societyCode){invalidateSocietyDataCaches_(societyCode);}
const FUND_MONTH_NAME_MAP_ = {
  jan: "01", january: "01",
  feb: "02", february: "02",
  mar: "03", march: "03",
  apr: "04", april: "04",
  may: "05",
  jun: "06", june: "06",
  jul: "07", july: "07",
  aug: "08", august: "08",
  sep: "09", sept: "09", september: "09",
  oct: "10", october: "10",
  nov: "11", november: "11",
  dec: "12", december: "12"
};
function fundDateKey_(v){
  if(v instanceof Date){
    if(isNaN(v.getTime()))return "";
    if(typeof Utilities!=="undefined"){
      try{return Utilities.formatDate(v,(typeof Session!=="undefined"&&Session.getScriptTimeZone())||"Asia/Kolkata","yyyy-MM-dd");}catch(e){}
    }
    return v.getFullYear()+"-"+String(v.getMonth()+1).padStart(2,"0")+"-"+String(v.getDate()).padStart(2,"0");
  }
  const s=String(v||"").trim();
  if(!s)return "";
  if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;
  if(/^\d{4}\/\d{2}\/\d{2}$/.test(s))return s.replace(/\//g,"-");
  const dmy=s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if(dmy)return dmy[3]+"-"+dmy[2].padStart(2,"0")+"-"+dmy[1].padStart(2,"0");
  const dMonY=s.match(/^(\d{1,2})[\s\/\-]([A-Za-z]{3,9})[\s\/\-](\d{4})$/);
  if(dMonY){
    const mm=FUND_MONTH_NAME_MAP_[dMonY[2].toLowerCase()];
    if(mm)return dMonY[3]+"-"+mm+"-"+dMonY[1].padStart(2,"0");
  }
  if(s.indexOf("T")>0||/[Zz]|[+-]\d{2}:?\d{2}$/.test(s)){
    const d=new Date(s);
    if(!isNaN(d.getTime())){
      if(typeof Utilities!=="undefined"){
        try{return Utilities.formatDate(d,(typeof Session!=="undefined"&&Session.getScriptTimeZone())||"Asia/Kolkata","yyyy-MM-dd");}catch(e){}
      }
      return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
    }
  }
  return s.slice(0,10);
}
function extractBillPeriodMonthKey_(billPeriodFrom){
  if(billPeriodFrom===null||billPeriodFrom===undefined||billPeriodFrom==="")return "";
  if(billPeriodFrom instanceof Date){
    const k=fundDateKey_(billPeriodFrom);
    return /^\d{4}-\d{2}-\d{2}/.test(k)?k.slice(0,7):"";
  }
  const s=String(billPeriodFrom).trim();
  if(!s)return "";
  const ym=s.match(/^(\d{4})[\/\-](\d{1,2})$/);
  if(ym){
    const mNum=Number(ym[2]);
    if(mNum>=1&&mNum<=12)return ym[1]+"-"+String(mNum).padStart(2,"0");
  }
  const myName=s.match(/^([A-Za-z]{3,9})[\s\/\-](\d{4})$/);
  if(myName){
    const mm=FUND_MONTH_NAME_MAP_[myName[1].toLowerCase()];
    if(mm)return myName[2]+"-"+mm;
  }
  const k=fundDateKey_(s);
  return /^\d{4}-\d{2}-\d{2}/.test(k)?k.slice(0,7):"";
}
const DUE_MONTH_ELIGIBILITY_THRESHOLD_PERCENT_ = 50;
function calculateInvoiceDueMonths_(billPeriodFrom, billPeriodTo) {
  const fromKey = extractBillPeriodMonthKey_(billPeriodFrom);
  const toKey = extractBillPeriodMonthKey_(billPeriodTo);
  const fromMatch = fromKey.match(/^(\d{4})-(\d{2})$/);
  const toMatch = toKey.match(/^(\d{4})-(\d{2})$/);
  if (!fromMatch || !toMatch) return 0;
  const fromYear = Number(fromMatch[1]);
  const fromMonth = Number(fromMatch[2]);
  const toYear = Number(toMatch[1]);
  const toMonth = Number(toMatch[2]);
  if (fromMonth < 1 || fromMonth > 12 || toMonth < 1 || toMonth > 12) return 0;
  const monthDiff = (toYear - fromYear) * 12 + (toMonth - fromMonth);
  return Math.max(1, monthDiff);
}
function isInvoiceDueMonthEligible_(invoiceAmount, outstandingAmount) {
  const invAmt = fundMoney_(invoiceAmount);
  const outAmt = fundMoney_(outstandingAmount);
  if (invAmt <= 0 || outAmt <= 0) return false;
  const outstandingPct = (outAmt / invAmt) * 100;
  return outstandingPct + 1e-9 >= DUE_MONTH_ELIGIBILITY_THRESHOLD_PERCENT_;
}
function fundTodayKey_(){try{return Utilities.formatDate(new Date(),Session.getScriptTimeZone()||"Asia/Kolkata","yyyy-MM-dd");}catch(e){return new Date().toISOString().slice(0,10);}}
function fundMoney_(v){
  if(typeof v==="number")return isFinite(v)?Math.round(v*100)/100:0;
  const cleaned=String(v===undefined||v===null?"":v).replace(/[^0-9.-]/g,"");
  const n=cleaned?Number(cleaned):0;
  return isFinite(n)?Math.round(n*100)/100:0;
}
function fundAccountKey_(value,accounts){
  const raw=String(value||"").trim().toLowerCase();if(!raw)return "UNMAPPED";
  for(let i=0;i<accounts.length;i++){
    const a=accounts[i];
    const candidates=[a.BankAccount_ID,a.Account_Name,a.Bank_Name,a.Account_Number,[a.Bank_Name,a.Account_Number].filter(Boolean).join(" ")]
      .map(x=>String(x||"").trim().toLowerCase()).filter(Boolean);
    if(candidates.includes(raw))return String(a.BankAccount_ID);
  }
  return "UNMAPPED";
}
function fundRowsForYear_(ss,fy,previousRows,initialCashOpening){
  const start=fundDateKey_(fy.Start_Date),end=fundDateKey_(fy.End_Date);
  const accounts=sheetObjects_(ss.getSheetByName("Bank Account Master"));
  const receipts=sheetObjects_(ss.getSheetByName("Fund Inflow Register")).filter(r=>String(r.Receipt_Status||r.Status||"").trim().toLowerCase()==="confirmed"&&fundDateKey_(r.Date_Of_Received)>=start&&fundDateKey_(r.Date_Of_Received)<=end);
  const expenses=sheetObjects_(ss.getSheetByName("Expense Register")).filter(e=>String(e.Expense_Status||e.Status||"").trim().toLowerCase()==="paid"&&fundDateKey_(e.Payment_Date)>=start&&fundDateKey_(e.Payment_Date)<=end);
  const existingByKey={};(previousRows||[]).forEach(r=>{existingByKey[String(r.Balance_Type)+"|"+String(r.Bank_Account_ID||"")]=r;});
  const receiptTotals={},expenseTotals={},unmapped={receipt:0,expense:0};
  receipts.forEach(r=>{const mode=String(r.Received_Mode||"").toLowerCase();const key=mode==="cash"?"CASH":fundAccountKey_(r.Bank_Account,accounts);const amount=fundMoney_(r.Received_Amount);if(key==="UNMAPPED")unmapped.receipt+=amount;receiptTotals[key]=(receiptTotals[key]||0)+amount;});
  expenses.forEach(e=>{const mode=String(e.Payment_Mode||"").toLowerCase();const key=mode==="cash"?"CASH":fundAccountKey_(e.Bank_Account,accounts);const amount=fundMoney_(e.Payment_Amount);if(key==="UNMAPPED")unmapped.expense+=amount;expenseTotals[key]=(expenseTotals[key]||0)+amount;});
  const keys=[{key:"CASH",type:"Cash",id:"",name:"Cash in Hand",account:null},...accounts.map(a=>({key:String(a.BankAccount_ID),type:"Bank",id:String(a.BankAccount_ID),name:String(a.Account_Name||a.Bank_Name||a.BankAccount_ID),account:a}))];
  if((receiptTotals.UNMAPPED||0)||(expenseTotals.UNMAPPED||0))keys.push({key:"UNMAPPED",type:"Unmapped",id:"",name:"Unmapped Bank Transactions",account:null});
  return keys.map(k=>{
    const prev=existingByKey[k.type+"|"+k.id]||existingByKey[(k.type==="Cash"?"Cash":"Bank")+"|"+k.id];
    const opening=prev?fundMoney_(prev.Closing_Balance):(previousRows&&previousRows.length?0:(k.type==="Bank"?fundMoney_(k.account&&k.account.Opening_Balance):k.type==="Cash"?fundMoney_(initialCashOpening):0));
    const received=fundMoney_(receiptTotals[k.key]||0),paid=fundMoney_(expenseTotals[k.key]||0),closing=fundMoney_(opening+received-paid);
    return {Balance_Type:k.type,Bank_Account_ID:k.id,Account_Display_Name:k.name,Opening_Balance:opening,Total_Fund_Received:received,Total_Fund_Utilized:paid,Other_Adjustment:0,Closing_Balance:closing,Actual_Closing_Balance:"",Reconciliation_Difference:"",Reconciliation_Status:"Pending",Finalization_Status:"Draft",Unmapped_Receipt_Amount:k.key==="UNMAPPED"?unmapped.receipt:0,Unmapped_Expense_Amount:k.key==="UNMAPPED"?unmapped.expense:0};
  });
}
function getYearEndContext_(ss,fyId){
  const years=sheetObjects_(ss.getSheetByName("Financial Year Master")).sort((a,b)=>fundDateKey_(a.Start_Date).localeCompare(fundDateKey_(b.Start_Date)));
  const fy=years.find(x=>String(x.FY_ID)===String(fyId));if(!fy)throw new Error("Selected Financial Year was not found.");
  const previous=years.filter(x=>fundDateKey_(x.End_Date)<fundDateKey_(fy.Start_Date)).sort((a,b)=>fundDateKey_(b.End_Date).localeCompare(fundDateKey_(a.End_Date)))[0]||null;
  const next=years.filter(x=>fundDateKey_(x.Start_Date)>fundDateKey_(fy.End_Date)).sort((a,b)=>fundDateKey_(a.Start_Date).localeCompare(fundDateKey_(b.Start_Date)))[0]||null;
  const sh=fundBalanceSheet_(ss),all=sheetObjects_(sh),current=all.filter(x=>String(x.FY_ID)===String(fy.FY_ID));
  const prevRows=previous?all.filter(x=>String(x.FY_ID)===String(previous.FY_ID)):[];
  if(previous&&(!prevRows.length||prevRows.some(x=>String(x.Finalization_Status)!=="Finalized")))throw new Error("The previous Financial Year must be finalized before this year can be prepared.");
  return {fy,previous,next,sh,all,current,prevRows,years};
}
function buildYearEndPreview_(ss,fyId,initialCashOpening){
  const c=getYearEndContext_(ss,fyId);
  if(c.current.length&&c.current.every(x=>String(x.Finalization_Status)==="Finalized"))return {fy:c.fy,previous:c.previous,next:c.next,rows:c.current,alreadyFinalized:true,canFinalize:false,unmappedTotal:0};
  let rows=fundRowsForYear_(ss,c.fy,c.prevRows,initialCashOpening);
  // If this FY already has a carried-forward opening, preserve it; never overwrite an approved opening.
  const currentByKey={};c.current.forEach(x=>currentByKey[String(x.Balance_Type)+"|"+String(x.Bank_Account_ID||"")]=x);
  rows=rows.map(r=>{const old=currentByKey[r.Balance_Type+"|"+r.Bank_Account_ID];return old?{...r,Opening_Balance:fundMoney_(old.Opening_Balance)}:r;});
  const unmappedTotal=rows.filter(r=>r.Balance_Type==="Unmapped").reduce((a,r)=>a+Number(r.Total_Fund_Received||0)+Number(r.Total_Fund_Utilized||0),0);
  return {fy:c.fy,previous:c.previous,next:c.next,rows,alreadyFinalized:false,canFinalize:fundDateKey_(c.fy.End_Date)<fundTodayKey_(),unmappedTotal};
}
function getYearEndClosingPreview_(session,body){
  requireRole_(session,["Admin"]);const ss=SpreadsheetApp.openById(session.databaseId);
  const preview=buildYearEndPreview_(ss,cleanText_(body.fyId,100),body.initialCashOpening);
  return json_({status:"success",data:preview,generatedAt:new Date().toISOString(),source:"Fund Balance Register + Fund Inflow Register + Expense Register"});
}
function computeFundBalanceSummaryData_(ss, societyCode, preYears, preReceipts, preExpenses, preBanks) {
  const years = Array.isArray(preYears) ? preYears : cachedMasterSheetObjects_(ss, societyCode, "Financial Year Master", false);
  const today = fundTodayKey_();
  const fy = years.find(x => fundDateKey_(x.Start_Date) <= today && fundDateKey_(x.End_Date) >= today)
    || years.find(x => String(x.Is_Current).toLowerCase() === "true")
    || years.slice().sort((a, b) => fundDateKey_(b.Start_Date).localeCompare(fundDateKey_(a.Start_Date)))[0];
  if (!fy) return { fy: null, openingFundBalance: 0, totalFundReceived: 0, totalFundUtilized: 0, availableFund: 0, sourceStatus: "No Financial Year configured" };
  const sh = fundBalanceSheet_(ss), rows = sheetObjects_(sh), current = rows.filter(x => String(x.FY_ID) === String(fy.FY_ID));
  const opening = current.length ? current.reduce((a, x) => a + fundMoney_(x.Opening_Balance), 0) : 0;
  const from = fundDateKey_(fy.Start_Date), to = fundDateKey_(fy.End_Date);
  const receiptRows = Array.isArray(preReceipts) ? preReceipts : sheetObjects_(ss.getSheetByName("Fund Inflow Register"));
  const expenseRows = Array.isArray(preExpenses) ? preExpenses : sheetObjects_(ss.getSheetByName("Expense Register"));
  const received = receiptRows.filter(x => String(x.Receipt_Status || x.Status || "").trim().toLowerCase() === "confirmed" && fundDateKey_(x.Date_Of_Received) >= from && fundDateKey_(x.Date_Of_Received) <= today && fundDateKey_(x.Date_Of_Received) <= to).reduce((a, x) => a + fundMoney_(x.Received_Amount), 0);
  const paid = expenseRows.filter(x => String(x.Expense_Status || x.Status || "").trim().toLowerCase() === "paid" && fundDateKey_(x.Payment_Date) >= from && fundDateKey_(x.Payment_Date) <= today && fundDateKey_(x.Payment_Date) <= to).reduce((a, x) => a + fundMoney_(x.Payment_Amount), 0);
  const prev = years.filter(x => fundDateKey_(x.End_Date) < from).sort((a, b) => fundDateKey_(b.End_Date).localeCompare(fundDateKey_(a.End_Date)))[0];
  let effectiveOpening = opening, sourceStatus = current.length ? "Fund Balance Register" : "Opening balance not finalized";
  if (!current.length && prev) {
    const prevRows = rows.filter(x => String(x.FY_ID) === String(prev.FY_ID));
    if (prevRows.length && prevRows.every(x => String(x.Finalization_Status) === "Finalized")) {
      effectiveOpening = prevRows.reduce((a, x) => a + fundMoney_(x.Closing_Balance), 0);
      sourceStatus = "Previous FY finalized closing balance";
    }
  }
  if (!current.length && !prev) {
    const bankRows = Array.isArray(preBanks) ? preBanks : cachedMasterSheetObjects_(ss, societyCode, "Bank Account Master", false);
    effectiveOpening = bankRows.reduce((a, x) => a + fundMoney_(x.Opening_Balance), 0);
    sourceStatus = "Initial Bank Account Master opening balances; cash opening defaults to zero";
  }
  return {
    fy,
    openingFundBalance: fundMoney_(effectiveOpening),
    totalFundReceived: fundMoney_(received),
    totalFundUtilized: fundMoney_(paid),
    availableFund: fundMoney_(effectiveOpening + received - paid),
    sourceStatus,
    generatedAt: new Date().toISOString()
  };
}
function getFundBalanceSummary_(session,body){
  enterRequestContext_();
  try {
    const viewSession=resolveViewSession_(session,body||{});
    requirePermission_(viewSession,"Reports","Can_View",viewSession.role);
    requireRole_(viewSession,["Admin","Accountant","Committee"]);
    const cache=CacheService.getScriptCache();
    const cacheVer=societyDataVersion_(session.societyCode);
    const cacheKey="FUND_BAL_"+cacheVer+"_"+sha256_(String(session.societyCode||""));
    if(!(body&&body.refresh)){
      const cached=cache.get(cacheKey);
      if(cached){try{return json_(JSON.parse(cached));}catch(e){cache.remove(cacheKey);}}
    }
    const ss=openSsCached_(session.databaseId);
    const data=computeFundBalanceSummaryData_(ss, session.societyCode);
    const payload={status:"success",data};
    const serialized=JSON.stringify(payload);if(serialized.length<=95000)cache.put(cacheKey,serialized,60);
    return json_(payload);
  } finally {
    exitRequestContext_();
  }
}
function finalizeYearEndClosing_(session,body){
  requireRole_(session,["Admin"]);const op=requireOperationId_(body),fyId=cleanText_(body.fyId,100),submitted=Array.isArray(body.rows)?body.rows:[];
  if(!fyId||!submitted.length||submitted.length>100)throw new Error("Select a Financial Year and provide its reconciliation rows.");
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try{
    const ss=SpreadsheetApp.openById(session.databaseId),ledger=operationLedger_(ss),prior=findOperation_(ledger,op);
    if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
    if(prior)throw new Error("A previous closing operation is incomplete; contact Admin before retrying.");
    const preview=buildYearEndPreview_(ss,fyId,body.initialCashOpening);if(preview.alreadyFinalized)throw new Error("This Financial Year has already been finalized.");
    if(!preview.canFinalize)throw new Error("The Financial Year end date has not passed. Closing cannot be finalized early.");
    const byKey={};submitted.forEach(r=>{byKey[String(r.Balance_Type)+"|"+String(r.Bank_Account_ID||"")]=r;});
    const rows=preview.rows.map(p=>{
      const r=byKey[p.Balance_Type+"|"+p.Bank_Account_ID];if(!r)throw new Error("Missing reconciliation for "+p.Account_Display_Name);
      if(p.Balance_Type==="Unmapped"&&(p.Total_Fund_Received||p.Total_Fund_Utilized))throw new Error("Unmapped bank transactions must be corrected before finalization.");
      const actual=Number(r.Actual_Closing_Balance);if(!isFinite(actual)||actual<0)throw new Error("Enter a valid actual closing balance for "+p.Account_Display_Name);
      const diff=fundMoney_(actual-p.Closing_Balance);if(Math.abs(diff)>0.009)throw new Error("Reconciliation difference for "+p.Account_Display_Name+" is not zero. Correct source entries or reconcile before finalizing.");
      return {...p,Actual_Closing_Balance:fundMoney_(actual),Reconciliation_Difference:diff,Reconciliation_Status:"Matched",Finalization_Status:"Finalized"};
    });
    const sh=fundBalanceSheet_(ss),existing=sheetObjects_(sh).filter(x=>String(x.FY_ID)===fyId);
    existing.forEach(x=>{if(String(x.Finalization_Status)==="Finalized")throw new Error("A finalized balance row cannot be changed.");});
    const nextExisting=preview.next?sheetObjects_(sh).filter(x=>String(x.FY_ID)===String(preview.next.FY_ID)):[];
    if(nextExisting.some(x=>String(x.Finalization_Status)==="Finalized"))throw new Error("Next Financial Year is already finalized; carry-forward cannot be overwritten.");
    writeOperation_(ledger,op,"finalizeYearEndClosing",fyId,"STARTED",{});
    const preparedAt=new Date();
    rows.forEach(r=>{
      const record={...r,Balance_ID:"FBR-"+randomHex_(8).toUpperCase(),FY_ID:fyId,FY_Name:preview.fy.FY_Name,Prepared_By:session.userId,Prepared_At:preparedAt,Reviewed_By:session.userId,Reviewed_At:preparedAt,Finalized_By:session.userId,Finalized_At:preparedAt,Remarks:cleanText_(body.remarks,500)};
      const old=existing.find(x=>String(x.Balance_Type)===String(r.Balance_Type)&&String(x.Bank_Account_ID||"")===String(r.Bank_Account_ID||""));
      if(old)updateByHeaders_(sh,old.__row,record,["Balance_ID","FY_ID","FY_Name","Balance_Type","Bank_Account_ID","Opening_Balance"]);else appendByHeaders_(sh,record);
    });
    // Create next FY's carried-forward opening rows only; receipt/payment totals remain zero.
    if(preview.next){
      rows.forEach(r=>{
        const old=nextExisting.find(x=>String(x.Balance_Type)===String(r.Balance_Type)&&String(x.Bank_Account_ID||"")===String(r.Bank_Account_ID||""));
        const carry={Balance_ID:"FBR-"+randomHex_(8).toUpperCase(),FY_ID:preview.next.FY_ID,FY_Name:preview.next.FY_Name,Balance_Type:r.Balance_Type,Bank_Account_ID:r.Bank_Account_ID,Account_Display_Name:r.Account_Display_Name,Opening_Balance:r.Closing_Balance,Total_Fund_Received:0,Total_Fund_Utilized:0,Other_Adjustment:0,Closing_Balance:r.Closing_Balance,Actual_Closing_Balance:"",Reconciliation_Difference:"",Reconciliation_Status:"Pending",Finalization_Status:"Opening Carried Forward",Prepared_By:session.userId,Prepared_At:preparedAt,Remarks:"Auto-carried from "+preview.fy.FY_Name};
        if(old)updateByHeaders_(sh,old.__row,carry,["Balance_ID","FY_ID","FY_Name","Balance_Type","Bank_Account_ID"]);else appendByHeaders_(sh,carry);
      });
    }
    const result={fyId,fyName:preview.fy.FY_Name,rowCount:rows.length,closingBalance:fundMoney_(rows.reduce((a,x)=>a+x.Closing_Balance,0)),nextFY:preview.next?preview.next.FY_Name:null,status:"Finalized"};
    writeOperation_(ledger,op,"finalizeYearEndClosing",fyId,"DONE",result);clearFundBalanceCache_(session.societyCode);auditEvent_(session,"FINALIZE","Fund Balance Register",fyId,"Year-end closing finalized and next FY opening carried forward","",result);
    return json_({status:"success",data:result});
  }finally{lock.releaseLock();}
}

function invoiceDueDetails_(invoiceRows, receiptRows, billRows) {
  const receiptStatusByTxn = {};
  const receiptStatusByRecNo = {};
  function upsertRecStatus_(map, key, status) {
    if (!key) return;
    if (!Object.prototype.hasOwnProperty.call(map, key) || map[key] !== "confirmed" || status === "confirmed") {
      map[key] = status;
    }
  }
  (receiptRows || []).forEach(r => {
    const status = String(r.Receipt_Status || r.Status || "").trim().toLowerCase();
    const txnId = String(r.Transaction_ID || r.TransactionID || r.Txn_ID || "").trim().toUpperCase();
    const recNo = String(r.Receipt_Number || r.Receipt_No || r.ReceiptNo || "").trim().toUpperCase();
    upsertRecStatus_(receiptStatusByTxn, txnId, status);
    upsertRecStatus_(receiptStatusByRecNo, recNo, status);
  });
  const canonicalInvoiceIdByUpper = {};
  const invoiceIdByNumberUpper = {};
  (invoiceRows || []).forEach(inv => {
    const id = cleanAllocInvoiceRef_(inv.InvoiceID || inv.Invoice_ID);
    const num = cleanAllocInvoiceRef_(inv.Invoice_Number || inv.Invoice_No);
    if (id) canonicalInvoiceIdByUpper[id.toUpperCase()] = id;
    if (id && num) invoiceIdByNumberUpper[num.toUpperCase()] = id;
  });
  const allocatedByInvoice = {};
  (billRows || []).forEach(b => {
    if (isExcludedAllocationRow_(b)) return;
    const txnId = String(b.Transaction_ID || b.TransactionID || b.Txn_ID || b.Receipt_Transaction_ID || "").trim().toUpperCase();
    const recStatus = txnId
      ? (Object.prototype.hasOwnProperty.call(receiptStatusByTxn, txnId)
        ? receiptStatusByTxn[txnId]
        : (Object.prototype.hasOwnProperty.call(receiptStatusByRecNo, txnId) ? receiptStatusByRecNo[txnId] : null))
      : null;
    if (recStatus !== null && recStatus !== "confirmed") return;
    const rawId = cleanAllocInvoiceRef_(b.InvoiceID || b.Invoice_ID);
    const rawNum = cleanAllocInvoiceRef_(b.Invoice_Number || b.Invoice_No);
    const id =
      (rawId ? (canonicalInvoiceIdByUpper[rawId.toUpperCase()] || invoiceIdByNumberUpper[rawId.toUpperCase()] || "") : "") ||
      (rawNum ? (invoiceIdByNumberUpper[rawNum.toUpperCase()] || canonicalInvoiceIdByUpper[rawNum.toUpperCase()] || "") : "") ||
      rawId;
    const amtVal = b.Allocated_Amount !== undefined && b.Allocated_Amount !== ""
      ? b.Allocated_Amount
      : (b.Allocation_Amount !== undefined && b.Allocation_Amount !== ""
        ? b.Allocation_Amount
        : (b.Allocated_Amt !== undefined && b.Allocated_Amt !== "" ? b.Allocated_Amt : b.Allocation_Amt));
    if (id) allocatedByInvoice[id] = fundMoney_((allocatedByInvoice[id] || 0) + Math.max(0, fundMoney_(amtVal)));
  });
  return (invoiceRows || []).map(inv => {
    const statusRaw = String(inv.Invoice_Status || "").trim().toLowerCase();
    const excluded = ["cancelled", "canceled", "draft", "pending_approval", "pending approval"].includes(statusRaw);
    const id = String(inv.InvoiceID || inv.Invoice_ID || "").trim();
    const net = Math.max(0, fundMoney_(inv.Net_Charge_Amount));
    const allocated = Math.max(0, allocatedByInvoice[id] || 0);
    const paid = excluded ? 0 : Math.min(net, allocated);
    const due = excluded ? 0 : Math.max(0, fundMoney_(net - allocated));
    return { inv, excluded, net, paid, due };
  });
}

function openingBalanceAtDate_(ss, fromDate) {
  const years = sheetObjects_(ss.getSheetByName("Financial Year Master")).sort((a, b) => fundDateKey_(a.Start_Date).localeCompare(fundDateKey_(b.Start_Date)));
  const target = fundDateKey_(fromDate) || fundTodayKey_();
  const fy = years.find(x => fundDateKey_(x.Start_Date) <= target && fundDateKey_(x.End_Date) >= target)
    || years.find(x => String(x.Is_Current).toLowerCase() === "true")
    || years[years.length - 1]
    || null;
  const fbrSheet = fundBalanceSheet_(ss);
  const fbrRows = sheetObjects_(fbrSheet);
  let fyOpening = 0;
  let openingSource = "Bank Account Master";
  let fyStart = "";
  if (fy) {
    fyStart = fundDateKey_(fy.Start_Date);
    const current = fbrRows.filter(x => String(x.FY_ID) === String(fy.FY_ID));
    if (current.length) {
      fyOpening = current.reduce((a, x) => a + fundMoney_(x.Opening_Balance), 0);
      openingSource = "Fund Balance Register";
    } else {
      const prev = years.filter(x => fundDateKey_(x.End_Date) < fyStart).sort((a, b) => fundDateKey_(b.End_Date).localeCompare(fundDateKey_(a.End_Date)))[0];
      const prevRows = prev ? fbrRows.filter(x => String(x.FY_ID) === String(prev.FY_ID)) : [];
      if (prevRows.length && prevRows.every(x => String(x.Finalization_Status) === "Finalized")) {
        fyOpening = prevRows.reduce((a, x) => a + fundMoney_(x.Closing_Balance), 0);
        openingSource = "Previous FY Finalized Closing";
      } else {
        fyOpening = sheetObjects_(ss.getSheetByName("Bank Account Master")).reduce((a, x) => a + fundMoney_(x.Opening_Balance), 0);
      }
    }
  } else {
    fyOpening = sheetObjects_(ss.getSheetByName("Bank Account Master")).reduce((a, x) => a + fundMoney_(x.Opening_Balance), 0);
  }
  let priorIn = 0, priorOut = 0;
  if (fyStart && target > fyStart) {
    priorIn = sheetObjects_(ss.getSheetByName("Fund Inflow Register"))
      .filter(x => String(x.Receipt_Status || x.Status || "").trim().toLowerCase() === "confirmed")
      .filter(x => { const d = fundDateKey_(x.Date_Of_Received); return d >= fyStart && d < target; })
      .reduce((a, x) => a + fundMoney_(x.Received_Amount), 0);
    priorOut = sheetObjects_(ss.getSheetByName("Expense Register"))
      .filter(x => String(x.Expense_Status || "").trim().toLowerCase() === "paid")
      .filter(x => { const d = fundDateKey_(x.Payment_Date); return d >= fyStart && d < target; })
      .reduce((a, x) => a + fundMoney_(x.Payment_Amount), 0);
  }
  return { fy, fyOpening: fundMoney_(fyOpening), openingBalance: fundMoney_(fyOpening + priorIn - priorOut), openingSource };
}

function getReports_(session, body) {
  const viewSession=resolveViewSession_(session,body||{});
  requirePermission_(viewSession,"Reports","Can_View",viewSession.role);
  const type=String(body.reportType||"");
  if(["Admin","Accountant","Committee"].indexOf(viewSession.role)<0) throw new Error("Permission denied.");
  const ss = SpreadsheetApp.openById(session.databaseId);
  if(type==="outstanding") {
    const invoiceSheet = ss.getSheetByName("Invoice_Register") || ss.getSheetByName("Invoice Register");
    const invoiceRows = invoiceSheet ? sheetObjects_(invoiceSheet) : [];
    const propRows = sheetObjects_(ss.getSheetByName("Property Master"));
    const ownerRows = sheetObjects_(ss.getSheetByName("Owner Master"));
    const ownHistory = sheetObjects_(ss.getSheetByName("Ownership History"));
    const receiptRows = sheetObjects_(ss.getSheetByName("Fund Inflow Register"));
    const billRows = sheetObjects_(ss.getSheetByName("Bill Wise Details"));
    const ownerById = {}; ownerRows.forEach(o => { if (o.OwnerID) ownerById[String(o.OwnerID)] = o; });
    const currentOwnByProp = {};
    ownHistory.forEach(h => {
      if (String(h.PropertyID || "") && String(h.Ownership_Status || "").trim().toLowerCase() === "current") {
        currentOwnByProp[String(h.PropertyID)] = h;
      }
    });
    const grouped={};
    propRows.forEach(p => {
      const pid = String(p.PropertyID || "");
      if (!pid) return;
      const curOwn = currentOwnByProp[pid] || {};
      const ownRec = ownerById[String(curOwn.OwnerID || "")] || {};
      grouped[pid] = {
        PropertyID: pid,
        Flat_No: p.Flat_No || p["Flat No."] || "",
        Block_Tower: p.Block_Tower || p["Block / Tower"] || "",
        Owner_Name: ownRec.Owner_Name || "",
        Invoice_Count: 0,
        _dueMonthKeys: {},
        Total_Billed: 0,
        Total_Paid: 0,
        Outstanding: 0
      };
    });
    invoiceDueDetails_(invoiceRows, receiptRows, billRows).forEach(({ inv, excluded, net, paid, due }) => {
      if (excluded) return;
      const k = String(inv.PropertyID || "");
      if (!k) return;
      if (!grouped[k]) {
        grouped[k] = {
          PropertyID: k,
          Flat_No: inv.Flat_Number || inv.Flat_No || "",
          Block_Tower: "",
          Owner_Name: inv.Owner_Name || (ownerById[String(inv.OwnerID || "")] || {}).Owner_Name || "",
          Invoice_Count: 0,
          _dueMonthKeys: {},
          Total_Billed: 0,
          Total_Paid: 0,
          Outstanding: 0
        };
      }
      if (!grouped[k].Owner_Name) {
        grouped[k].Owner_Name = inv.Owner_Name || (ownerById[String(inv.OwnerID || "")] || {}).Owner_Name || "";
      }
      grouped[k].Invoice_Count++;
      if (due > 0) {
        const bm = extractBillPeriodMonthKey_(inv.Bill_Period_From);
        if (bm) grouped[k]._dueMonthKeys[bm] = true;
      }
      grouped[k].Total_Billed = fundMoney_(grouped[k].Total_Billed + net);
      grouped[k].Total_Paid = fundMoney_(grouped[k].Total_Paid + paid);
      grouped[k].Outstanding = fundMoney_(grouped[k].Outstanding + due);
    });
    const data=Object.values(grouped).map(g=>({
      PropertyID: g.PropertyID,
      Flat_No: g.Flat_No,
      Block_Tower: g.Block_Tower,
      Owner_Name: g.Owner_Name,
      Invoice_Count: g.Invoice_Count,
      Due_Months: Object.keys(g._dueMonthKeys).length,
      Total_Billed: g.Total_Billed,
      Total_Paid: g.Total_Paid,
      Outstanding: g.Outstanding
    })).sort((a,b)=>(b.Outstanding-a.Outstanding)||String(a.Flat_No).localeCompare(String(b.Flat_No)));
    const pendingCount = data.filter(x => x.Outstanding > 0).length;
    return json_({status:"success",reportType:type,data,summary:{propertyCount:data.length,pendingCount,totalOutstanding:fundMoney_(data.reduce((a,x)=>a+x.Outstanding,0))},generatedAt:new Date().toISOString(),auditStatus:"system-generated"});
  }
  if(type==="receiptPayment") {
    const from=fundDateKey_(body.fromDate||"0000-01-01")||"0000-01-01";
    const to=fundDateKey_(body.toDate||"9999-12-31")||"9999-12-31";
    const fmtDmy_ = (v) => { const k = fundDateKey_(v); if (!k || k.length < 10) return ""; const p = k.split("-"); return p[2]+"/"+p[1]+"/"+p[0]; };
    const invSheet = ss.getSheetByName("Invoice_Register") || ss.getSheetByName("Invoice Register");
    const billSheet = ss.getSheetByName("Bill Wise Details");
    const invById = {}; const invByNum = {};
    if (invSheet) {
      sheetObjects_(invSheet).forEach(inv => {
        const iid = String(inv.InvoiceID || inv.Invoice_ID || "").trim().toUpperCase();
        const inum = String(inv.Invoice_Number || inv.Invoice_No || "").trim().toUpperCase();
        if (iid) invById[iid] = inv;
        if (inum) invByNum[inum] = inv;
      });
    }
    const allocByTxn = {};
    if (billSheet) {
      sheetObjects_(billSheet).forEach(al => {
        const st = String(al.Allocation_Status || al.Status || "").trim().toLowerCase();
        if (["cancelled","canceled","rejected","void","reversed"].indexOf(st) >= 0) return;
        const tid = String(al.Transaction_ID || al.TransactionID || "").trim().toUpperCase();
        if (!tid) return;
        if (!allocByTxn[tid]) allocByTxn[tid] = [];
        allocByTxn[tid].push(al);
      });
    }
    const receipts=sheetObjects_(ss.getSheetByName("Fund Inflow Register"))
      .filter(x=>String(x.Receipt_Status||x.Status||"").trim().toLowerCase()==="confirmed")
      .filter(x=>{const d=fundDateKey_(x.Date_Of_Received);return d&&d>=from&&d<=to;})
      .map(x=>{
        const tid = String(x.Transaction_ID || "").trim().toUpperCase();
        const matchedAllocs = tid ? (allocByTxn[tid] || []) : [];
        const purposes = [];
        matchedAllocs.forEach(al => {
          const iid = String(al.InvoiceID || al.Invoice_ID || "").trim().toUpperCase();
          const inum = String(al.Invoice_Number || al.Invoice_No || "").trim().toUpperCase();
          const inv = (iid && invById[iid]) || (inum && invByNum[inum]);
          if (!inv) return;
          const p = String(inv.Purpose || "").trim();
          if (p && purposes.indexOf(p) < 0) purposes.push(p);
        });
        const unalloc = fundMoney_(x.Unallocated_Amount);
        const recAmt = fundMoney_(x.Received_Amount);
        const explicitPurpose = String(x.Purpose || "").trim();
        const resolvedPurpose = explicitPurpose || (purposes.length ? purposes.join(", ") : (unalloc > 0 && unalloc >= recAmt ? "Advance Receipt" : String(x.Remarks || "").trim() || "—"));
        return {Transaction_ID:x.Transaction_ID,Receipt_Number:x.Receipt_Number,Date_Of_Received:fundDateKey_(x.Date_Of_Received),PropertyID:x.PropertyID,Flat_No:x.Flat_No,Owner_Name:x.Owner_Name,Purpose:resolvedPurpose,Received_Amount:recAmt,Unallocated_Amount:unalloc,Received_Mode:x.Received_Mode,Bank_Account:x.Bank_Account,Remarks:x.Remarks||""};
      });
    const expenses=sheetObjects_(ss.getSheetByName("Expense Register"))
      .filter(x=>String(x.Expense_Status||"").trim().toLowerCase()==="paid")
      .filter(x=>{const d=fundDateKey_(x.Payment_Date);return d&&d>=from&&d<=to;})
      .map(x=>({Expense_ID:x.Expense_ID,Voucher_No:x.Voucher_No,Payment_Date:fundDateKey_(x.Payment_Date),Expense_Category:x.Expense_Category,Payee_Name:x.Payee_Name,Particulars:x.Particulars||x.Remarks||"",Payment_Amount:fundMoney_(x.Payment_Amount),Payment_Mode:x.Payment_Mode,Bank_Account:x.Bank_Account}));
    const totalIn=fundMoney_(receipts.reduce((a,x)=>a+x.Received_Amount,0));
    const totalOut=fundMoney_(expenses.reduce((a,x)=>a+x.Payment_Amount,0));
    const ob=openingBalanceAtDate_(ss,from);
    const closingBalance=fundMoney_(ob.openingBalance+totalIn-totalOut);
    const reportData={openingBalance:ob.openingBalance,openingSource:ob.openingSource,closingBalance,receiptCount:receipts.length,expenseCount:expenses.length,receipts,expenses,totalReceipts:totalIn,totalPayments:totalOut,netCashMovement:fundMoney_(totalIn-totalOut)};
    return json_({status:"success",reportType:type,period:{from,to},data:reportData,generatedAt:new Date().toISOString(),auditStatus:"system-generated"});
  }
  if(type==="ownerOutstanding") {
    const invoiceSheet = ss.getSheetByName("Invoice_Register") || ss.getSheetByName("Invoice Register");
    const invoiceRows = invoiceSheet ? sheetObjects_(invoiceSheet) : [];
    const ownerRows = sheetObjects_(ss.getSheetByName("Owner Master"));
    const propRows = sheetObjects_(ss.getSheetByName("Property Master"));
    const receiptRows = sheetObjects_(ss.getSheetByName("Fund Inflow Register"));
    const billRows = sheetObjects_(ss.getSheetByName("Bill Wise Details"));
    const ownerById = {}; ownerRows.forEach(o => { if (o.OwnerID) ownerById[String(o.OwnerID)] = o; });
    const propById = {}; propRows.forEach(p => { if (p.PropertyID) propById[String(p.PropertyID)] = p; });
    const grouped={};
    invoiceDueDetails_(invoiceRows, receiptRows, billRows).forEach(({ inv, excluded, net, paid, due }) => {
      if (excluded || !(due > 0)) return;
      const k = String(inv.OwnerID || inv.Owner_Name || inv.PropertyID || "UNMAPPED");
      const ownerRec = ownerById[String(inv.OwnerID || "")] || {};
      const propRec = propById[String(inv.PropertyID || "")] || {};
      if (!grouped[k]) grouped[k] = { OwnerID: String(inv.OwnerID || "—"), Owner_Name: inv.Owner_Name || ownerRec.Owner_Name || "Registered Owner", _props: {}, _dueMonthKeys: {}, Flat_Numbers: "", Property_Count: 0, Invoice_Count: 0, Total_Billed: 0, Total_Paid: 0, Outstanding: 0 };
      const pid = String(inv.PropertyID || "");
      if (pid) grouped[k]._props[pid] = String(inv.Flat_Number || inv.Flat_No || propRec.Flat_No || pid);
      const bm = extractBillPeriodMonthKey_(inv.Bill_Period_From);
      if (bm) grouped[k]._dueMonthKeys[bm] = true;
      grouped[k].Invoice_Count++;
      grouped[k].Total_Billed = fundMoney_(grouped[k].Total_Billed + net);
      grouped[k].Total_Paid = fundMoney_(grouped[k].Total_Paid + paid);
      grouped[k].Outstanding = fundMoney_(grouped[k].Outstanding + due);
    });
    const data = Object.values(grouped).map(g => {
      const flats = Object.values(g._props);
      return { OwnerID: g.OwnerID, Owner_Name: g.Owner_Name, Property_Count: flats.length, Flat_Numbers: flats.join(", "), Invoice_Count: g.Invoice_Count, Due_Months: Object.keys(g._dueMonthKeys).length, Total_Billed: g.Total_Billed, Total_Paid: g.Total_Paid, Outstanding: g.Outstanding };
    }).sort((a,b) => b.Outstanding - a.Outstanding);
    return json_({status:"success",reportType:type,data,summary:{ownerCount:data.length,totalOutstanding:fundMoney_(data.reduce((a,x)=>a+x.Outstanding,0))},generatedAt:new Date().toISOString(),auditStatus:"system-generated"});
  }
  if(type==="ownershipOutstanding") {
    const invCtx = societySheet_(session,"Invoice_Register");
    const invoiceRows = sheetObjects_(invCtx.sh);
    const ownershipRows = sheetObjects_(societySheet_(session,"Ownership History").sh);
    const propertyRows = sheetObjects_(societySheet_(session,"Property Master").sh);
    const ownerRows = sheetObjects_(societySheet_(session,"Owner Master").sh);
    const receiptRows = sheetObjects_(invCtx.ss.getSheetByName("Fund Inflow Register"));
    const billRows = sheetObjects_(invCtx.ss.getSheetByName("Bill Wise Details"));
    const rateRows = sheetObjects_(invCtx.ss.getSheetByName("Rate Master"));
    const result = buildOwnershipOutstandingRows_(invoiceRows, ownershipRows, propertyRows, ownerRows, receiptRows, billRows, rateRows);
    return json_({
      status:"success",
      reportType:type,
      data:result.data,
      purposeRows:result.purposeRows,
      byPurpose:result.byPurpose,
      summary:result.summary,
      generatedAt:new Date().toISOString(),
      auditStatus:"system-generated",
      note:"Outstanding is grouped by Ownership_ID and segregated by Purpose with Paid amounts checked from Bill Wise Details (Invoice & Owner wise) and Confirmed receipts in Fund Inflow Register. Unlinked legacy invoices are shown separately and require manual ownership verification."
    });
  }
  if(type==="ownershipStatement") {
    const invCtx = societySheet_(session,"Invoice_Register");
    const invoiceRows = sheetObjects_(invCtx.sh);
    const ownershipRows = sheetObjects_(societySheet_(session,"Ownership History").sh);
    const propertyRows = sheetObjects_(societySheet_(session,"Property Master").sh);
    const ownerRows = sheetObjects_(societySheet_(session,"Owner Master").sh);
    const receiptRows = sheetObjects_(invCtx.ss.getSheetByName("Fund Inflow Register"));
    const billRows = sheetObjects_(invCtx.ss.getSheetByName("Bill Wise Details"));
    const rateRows = sheetObjects_(invCtx.ss.getSheetByName("Rate Master"));
    const result = buildOwnershipStatementRows_(invoiceRows, ownershipRows, propertyRows, ownerRows, receiptRows, billRows, rateRows, {
      fyStartDate: body.fromDate || body.fyStartDate || "",
      fyEndDate: body.toDate || body.fyEndDate || "",
      asOfDate: body.asOfDate || ""
    });
    return json_({
      status:"success",
      reportType:type,
      data:result.data,
      summary:result.summary,
      generatedAt:new Date().toISOString(),
      auditStatus:"system-generated",
      note:"Ownership-wise Statement includes all ownership records (outstanding, zero balance, and advance balance) using Ownership_ID separation."
    });
  }
  if(type==="expenseSummary") {
    const from=fundDateKey_(body.fromDate||"0000-01-01")||"0000-01-01";
    const to=fundDateKey_(body.toDate||"9999-12-31")||"9999-12-31";
    const rows=sheetObjects_(ss.getSheetByName("Expense Register"))
      .filter(x=>String(x.Expense_Status||"").trim().toLowerCase()==="paid")
      .filter(x=>{const d=fundDateKey_(x.Payment_Date);return d&&d>=from&&d<=to;});
    const grouped={};
    rows.forEach(x=>{
      const k=String(x.Expense_Category||"Uncategorized");
      if(!grouped[k])grouped[k]={Category:k,Count:0,Total:0};
      grouped[k].Count++;
      grouped[k].Total=fundMoney_(grouped[k].Total+fundMoney_(x.Payment_Amount));
    });
    const data=Object.values(grouped).sort((a,b)=>b.Total-a.Total);
    return json_({status:"success",reportType:type,period:{from,to},data,summary:{voucherCount:rows.length,totalPaid:fundMoney_(data.reduce((a,x)=>a+x.Total,0))},generatedAt:new Date().toISOString(),auditStatus:"system-generated"});
  }
  if(type==="financialYear") {
    const from=fundDateKey_(body.fromDate||"0000-01-01")||"0000-01-01";
    const to=fundDateKey_(body.toDate||"9999-12-31")||"9999-12-31";
    const invoiceSheet=ss.getSheetByName("Invoice_Register")||ss.getSheetByName("Invoice Register");
    const invoiceRows=invoiceSheet?sheetObjects_(invoiceSheet):[];
    const receiptRows=sheetObjects_(ss.getSheetByName("Fund Inflow Register"));
    const billRows=sheetObjects_(ss.getSheetByName("Bill Wise Details"));
    const rateRows=sheetObjects_(ss.getSheetByName("Rate Master"));
    const rateByIdUpper={};
    rateRows.forEach(r=>{const rid=String(r.Rate_ID||"").trim().toUpperCase();if(rid)rateByIdUpper[rid]=r;});
    const nonMaintRe=/(sinking\s*fund|parking|electricity|water\s*charge|repair\s*levy|corpus)/i;
    const maintRe=/(maintenance|রক্ষণাবেক্ষণ|\bcam\b)/i;
    const allDue=invoiceDueDetails_(invoiceRows,receiptRows,billRows);
    const filteredInv=allDue.filter(({inv,excluded})=>{
      if(excluded)return false;
      const d=fundDateKey_(inv.Billing_Date)||fundDateKey_(inv.Bill_Period_From);
      return d&&d>=from&&d<=to;
    });
    const receipts=receiptRows.filter(x=>String(x.Receipt_Status||x.Status||"").trim().toLowerCase()==="confirmed").filter(x=>{const d=fundDateKey_(x.Date_Of_Received);return d&&d>=from&&d<=to;});
    const expenses=sheetObjects_(ss.getSheetByName("Expense Register")).filter(x=>String(x.Expense_Status||x.Status||"").trim().toLowerCase()==="paid").filter(x=>{const d=fundDateKey_(x.Payment_Date);return d&&d>=from&&d<=to;});
    const ob=openingBalanceAtDate_(ss,from);
    const totalReceipts=fundMoney_(receipts.reduce((a,x)=>a+Math.max(0,fundMoney_(x.Received_Amount)),0));
    const totalPaidExpenses=fundMoney_(expenses.reduce((a,x)=>a+Math.max(0,fundMoney_(x.Payment_Amount)),0));
    const isMaintenanceInv=(inv)=>{
      const rid=String(inv.Rate_ID||"").trim().toUpperCase();
      const rate=rid?(rateByIdUpper[rid]||null):null;
      const hay=[inv.Purpose,inv.Remarks,rate&&rate.Rate_Name,rate&&rate.Rate_Type,rate&&rate.Calculation_Basis,rate&&rate.Description].filter(Boolean).join(" ").trim();
      if(!hay)return true;
      if(nonMaintRe.test(hay)&&!maintRe.test(hay))return false;
      return maintRe.test(hay);
    };
    const matchesPeriod=(inv)=>{
      const bf=fundDateKey_(inv.Bill_Period_From),bt=fundDateKey_(inv.Bill_Period_To),bd=fundDateKey_(inv.Billing_Date);
      if(bf&&bt)return bf<=to&&bt>=from;
      const ref=bd||bf||bt;
      return Boolean(ref&&ref>=from&&ref<=to);
    };
    const maintenanceInv = allDue.filter(({ inv, excluded }) => !excluded && isMaintenanceInv(inv) && matchesPeriod(inv));
    const maintenanceBilled = fundMoney_(maintenanceInv.reduce((a, x) => a + x.net, 0));
    const maintenanceCollected = fundMoney_(maintenanceInv.reduce((a, x) => a + x.paid, 0));
    const maintenanceCollectionRate = maintenanceBilled > 0 ? ((maintenanceCollected / maintenanceBilled) * 100).toFixed(1) : "0";
    return json_({status:"success",reportType:type,period:{from,to},data:{fyName:ob.fy?ob.fy.FY_Name:"",openingFundBalance:ob.openingBalance,openingSource:ob.openingSource,closingFundBalance:fundMoney_(ob.openingBalance+totalReceipts-totalPaidExpenses),invoiceCount:filteredInv.length,receiptCount:receipts.length,expenseCount:expenses.length,billed:fundMoney_(filteredInv.reduce((a,x)=>a+x.net,0)),receipts:totalReceipts,paidExpenses:totalPaidExpenses,outstanding:fundMoney_(filteredInv.reduce((a,x)=>a+x.due,0)),maintenanceBilled,maintenanceCollected,maintenanceCollectionRate},generatedAt:new Date().toISOString(),auditStatus:"system-generated"});
  }
  if(type==="balanceSheet") {
    const journal=ss.getSheetByName("_Journal Ledger");
    const snapshots=ss.getSheetByName("Report Snapshot Register");
    const accountHeadSheet=ss.getSheetByName("Account Head Master");
    const asOfDate=fundDateKey_(body.asOfDate||"9999-12-31")||"9999-12-31";
    const posted=journal?sheetObjects_(journal).filter(x=>String(x.Status)==="Posted"&&fundDateKey_(x.Journal_Date)<=asOfDate):[];
    const accounts={};
    posted.forEach(x=>{
      const key=String(x.Account_Name||"Unmapped");
      if(!accounts[key])accounts[key]={Account_Code:String(x.Account_Code||""),Account_Name:key,Account_Type:String(x.Account_Type||"Unclassified"),Debit:0,Credit:0,Net:0};
      accounts[key].Debit+=Number(x.Debit||0);accounts[key].Credit+=Number(x.Credit||0);
    });
    const rows=Object.values(accounts);
    rows.forEach(x=>x.Net=x.Debit-x.Credit);
    const totalDebit=rows.reduce((a,x)=>a+x.Debit,0),totalCredit=rows.reduce((a,x)=>a+x.Credit,0);
    const assetTotal=rows.filter(x=>x.Account_Type==="Asset").reduce((a,x)=>a+x.Net,0);
    const liabilityTotal=rows.filter(x=>x.Account_Type==="Liability").reduce((a,x)=>a-x.Net,0);
    const equityBase=rows.filter(x=>["Equity","Fund"].includes(x.Account_Type)).reduce((a,x)=>a-x.Net,0);
    const income=rows.filter(x=>x.Account_Type==="Income").reduce((a,x)=>a-x.Net,0);
    const expenses=rows.filter(x=>x.Account_Type==="Expense").reduce((a,x)=>a+x.Net,0);
    const equityTotal=equityBase+income-expenses;
    const difference=Math.round((assetTotal-liabilityTotal-equityTotal)*100)/100;
    const hasOpeningBalances=posted.some(x=>x.Source_Type==="Opening Balance");
    const latest=snapshots?sheetObjects_(snapshots).filter(x=>x.Report_Type==="Balance Sheet"&&x.Status==="Approved").sort((a,b)=>String(b.Approved_At).localeCompare(String(a.Approved_At)))[0]:null;
    const accountHeads=accountHeadSheet?sheetObjects_(accountHeadSheet):[];
    return json_({status:"success",reportType:type,data:{accounts:rows,accountHeads,totalDebit,totalCredit,assetTotal,liabilityTotal,equityBase,income,expenses,equityTotal,difference,balanced:Math.abs(totalDebit-totalCredit)<0.01&&Math.abs(difference)<0.01,hasOpeningBalances,postedJournalCount:posted.length},generatedAt:new Date().toISOString(),auditStatus:latest?"latest-approved-snapshot-exists":"draft-unapproved",latestApprovedSnapshot:latest||null,warning:"Internal system-generated statement. It is not an independent statutory audit; confirm account mapping and opening balances with your auditor."});
  }
  throw new Error("Unsupported report type.");
}

function createReportSnapshot_(session, body) {
  requireRole_(session,["Admin","Accountant"]);
  const type=String(body.reportType||"");
  if(type!=="Balance Sheet") throw new Error("Only Balance Sheet snapshots are supported by this approval workflow.");
  const asOfDate=cleanText_(body.asOfDate,20)||new Date().toISOString().slice(0,10);
  const report=JSON.parse(getReports_(session,{reportType:"balanceSheet",asOfDate}).getContent());
  if(!report.data||!report.data.hasOpeningBalances) throw new Error("Opening balances must be posted before creating a Balance Sheet snapshot.");
  if(!report.data.balanced) throw new Error("Trial balance is not balanced; snapshot cannot be submitted.");
  const ss=SpreadsheetApp.openById(session.databaseId),sh=ensureInternalSheet_(ss,"Report Snapshot Register",["Snapshot_ID","Report_Type","As_Of_Date","Payload_JSON","Payload_SHA256","Created_By","Created_At","Status","Approved_By","Approved_At","Remarks"]);
  const id="RPT-"+randomHex_(8).toUpperCase(),payload=JSON.stringify(report.data),hash=sha256_(payload);
  appendByHeaders_(sh,{Snapshot_ID:id,Report_Type:type,As_Of_Date:asOfDate,Payload_JSON:payload,Payload_SHA256:hash,Created_By:session.userId,Created_At:new Date(),Status:"Pending Approval",Remarks:cleanText_(body.remarks,500)});
  auditEvent_(session,"CREATE","Report Snapshot Register",id,"Balance Sheet snapshot submitted for approval","",{hash,reportType:type});
  return json_({status:"success",data:{snapshotId:id,hash,status:"Pending Approval"}});
}

function listReportSnapshots_(session,body){
  requireRole_(session,["Admin","Accountant"]);
  const sh=SpreadsheetApp.openById(session.databaseId).getSheetByName("Report Snapshot Register");
  const rows=sh?sheetObjects_(sh):[];
  const safe=rows.slice(-100).reverse().map(x=>({Snapshot_ID:x.Snapshot_ID,Report_Type:x.Report_Type,As_Of_Date:x.As_Of_Date,Created_By:x.Created_By,Created_At:x.Created_At,Status:x.Status,Approved_By:x.Approved_By,Approved_At:x.Approved_At,Payload_SHA256:x.Payload_SHA256}));
  return json_({status:"success",data:safe});
}

function approveReportSnapshot_(session, body) {
  requireRole_(session,["Admin"]);
  const id=cleanText_(body.snapshotId,80),ss=SpreadsheetApp.openById(session.databaseId),sh=ensureInternalSheet_(ss,"Report Snapshot Register",["Snapshot_ID","Report_Type","As_Of_Date","Payload_JSON","Payload_SHA256","Created_By","Created_At","Status","Approved_By","Approved_At","Remarks"]);
  const f=rowById_(sh,"Snapshot_ID",id);if(!f)throw new Error("Report snapshot not found.");
  const r=objectFromRow_(f.headers,f.values);if(r.Status!=="Pending Approval")throw new Error("Only pending report snapshots can be approved.");
  if(String(r.Created_By)===String(session.userId))throw new Error("The creator cannot approve their own report snapshot.");
  if(sha256_(String(r.Payload_JSON||""))!==String(r.Payload_SHA256||""))throw new Error("Report snapshot hash verification failed.");
  updateByHeaders_(sh,f.row,{Status:"Approved",Approved_By:session.userId,Approved_At:new Date()},["Snapshot_ID","Payload_JSON","Payload_SHA256","Created_By","Created_At"]);
  auditEvent_(session,"APPROVE","Report Snapshot Register",id,"Balance Sheet snapshot approved",r,{Status:"Approved",Approved_By:session.userId});
  return json_({status:"success",data:{snapshotId:id,status:"Approved"}});
}


function residentCanAccessLinkedFile_(session,registered){
  const norm=v=>String(v==null?"":v).trim().toUpperCase();
  const category=String(registered.Category||"").trim().toLowerCase(),module=String(registered.Related_Module||"").trim(),recordId=String(registered.Related_Record_ID||"").trim();
  const regProp=String(registered.PropertyID||"").trim(),sessProp=String(session.propertyId||"").trim();
  const societyWideCategory=["notice attachment","gallery photo"].includes(category);
  if((!societyWideCategory||regProp)&&norm(regProp)!==norm(sessProp))return false;
  if(category==="kyc")return norm(registered.Uploaded_By)===norm(session.userId);
  if(["owner document","ownership document"].includes(category)){
    if(!registered.OwnerID)return false;
    const current=sheetObjects_(societySheet_(session,"Ownership History").sh).filter(x=>norm(x.PropertyID)===norm(sessProp)&&norm(x.Ownership_Status)==="CURRENT");
    return current.some(x=>norm(x.OwnerID)===norm(registered.OwnerID)&&norm(x.Ownership_ID)===norm(session.ownershipId)&&(!session.ownerId||norm(session.ownerId)===norm(x.OwnerID)));
  }
  if(category==="activity request attachment"){
    if(module!=="activityRequests"||!recordId)return norm(registered.Uploaded_By)===norm(session.userId);
    const sh=societySheet_(session,"Activity Request Register").sh,found=rowById_(sh,"Request_ID",recordId);if(!found)return false;
    const r=objectFromRow_(found.headers,found.values);
    return norm(r.PropertyID)===norm(sessProp)&&(!r.Ownership_ID||norm(r.Ownership_ID)===norm(session.ownershipId));
  }
  if(category==="payment proof"){
    if(module!=="receipts"||!recordId)return norm(registered.Uploaded_By)===norm(session.userId);
    const sh=societySheet_(session,"Fund Inflow Register").sh,found=rowById_(sh,"Transaction_ID",recordId);if(!found)return false;
    const r=objectFromRow_(found.headers,found.values);
    return norm(r.PropertyID)===norm(sessProp)&&(!session.ownershipId||norm(r.Ownership_ID)===norm(session.ownershipId));
  }
  if(category==="invoice pdf"){
    if(module!=="invoices"||!recordId)return false;
    const sh=societySheet_(session,"Invoice_Register").sh,found=rowById_(sh,"InvoiceID",recordId);if(!found)return false;
    const r=objectFromRow_(found.headers,found.values);
    return norm(r.PropertyID)===norm(sessProp)&&(!session.ownershipId||norm(r.Ownership_ID)===norm(session.ownershipId));
  }
  if(category==="notice attachment"){
    if(module!=="notices"||!recordId)return false;
    const sh=societySheet_(session,"Notice Master").sh,found=rowById_(sh,"Notice_ID",recordId);if(!found)return false;
    const r=objectFromRow_(found.headers,found.values),visibility=String(r.Visibility||"").trim().toLowerCase();
    const status=String(r.Notice_Status||r.Status||"").trim().toLowerCase();
    if(!["published","active"].includes(status))return false;
    const todayKey=fundDateKey_(new Date()),pubKey=fundDateKey_(r.Publish_Date),expKey=fundDateKey_(r.Expiry_Date);
    if(pubKey&&pubKey>todayKey)return false;
    if(expKey&&expKey<todayKey)return false;
    if(!visibility||["all","public","all residents","residents only","residents","all owners","all members"].includes(visibility))return true;
    if(visibility==="owners only"||visibility==="owner only")return sheetObjects_(societySheet_(session,"Ownership History").sh).some(x=>norm(rowField_(x,["PropertyID","Property_ID","Property ID"]))===norm(sessProp)&&norm(rowField_(x,["Ownership_Status","Ownership Status"]))==="CURRENT");
    if(visibility==="tenants only"||visibility==="tenant only")return sheetObjects_(societySheet_(session,"Tenant Master").sh).some(t=>norm(rowField_(t,["PropertyID","Property_ID","Property ID"]))===norm(sessProp)&&String(t.Status||"").trim().toLowerCase()==="active");
    if(visibility==="selected properties"||visibility==="selected flats"){
      const selected=String(r.Selected_Properties||r["Selected Properties"]||r.Target_Properties||r.PropertyIDs||r.PropertyID||"").split(/[,;|]+/).map(x=>norm(x)).filter(Boolean);
      return selected.includes(norm(sessProp));
    }
    return false;
  }
  if(category==="gallery photo"){
    if(!["gallery","galleryPhotos"].includes(module)||!recordId)return false;
    let galleryId=recordId;
    if(module==="galleryPhotos"){
      const ss=openSsCached_(session.databaseId);
      const pSh=ss.getSheetByName("Gallery_Photos")||ss.getSheetByName("Gallery Photos");
      const pFound=pSh?rowById_(pSh,"Photo_ID",recordId):null;
      if(!pFound)return false;
      const pRec=objectFromRow_(pFound.headers,pFound.values);
      if(["inactive","archived","deleted"].includes(String(pRec.Status||"").trim().toLowerCase()))return false;
      galleryId=String(pRec.Gallery_ID||"").trim();
      if(!galleryId)return false;
    }
    const sh=societySheet_(session,"Gallery Master").sh,found=rowById_(sh,"Gallery_ID",galleryId);if(!found)return false;
    const r=objectFromRow_(found.headers,found.values),visibility=String(r.Visibility||"").trim().toLowerCase();
    if(["inactive","archived","deleted"].includes(String(r.Status||"").trim().toLowerCase()))return false;
    if(["committee","committee only","admin","admin only","staff","staff only"].includes(visibility))return false;
    return !visibility||["all","public","residents only","all residents","residents","all members","owners only","tenants only"].includes(visibility);
  }
  return norm(registered.Uploaded_By)===norm(session.userId);
}

function listPrivateFiles_(session, body) {
  const viewSession=resolveViewSession_(session,body||{});
  const ss=SpreadsheetApp.openById(session.databaseId),sh=ss.getSheetByName("_File Registry");
  if(!sh)return json_({status:"success",data:[]});
  let rows=sheetObjects_(sh);
  if(viewSession.role==="Resident")rows=rows.filter(x=>residentCanAccessLinkedFile_(viewSession,x)&&!["bank statement","expense voucher"].includes(String(x.Category||"").toLowerCase()));
  if(viewSession.role==="Committee")rows=rows.filter(x=>!["kyc","owner document","ownership document","bank statement"].includes(String(x.Category||"").toLowerCase()));
  if(viewSession.role==="Accountant")rows=rows.filter(x=>!["kyc","owner document","ownership document"].includes(String(x.Category||"").toLowerCase()));
  if(body.category)rows=rows.filter(x=>String(x.Category)===String(body.category));
  return json_({status:"success",data:rows.slice(-Math.min(200,Math.max(1,Number(body.limit)||100))).reverse()});
}

function ensureInternalSheet_(ss,name,headers) {
  let sh=ss.getSheetByName(name);
  if(!sh){sh=ss.insertSheet(name);sh.getRange(1,1,1,headers.length).setValues([headers]);sh.hideSheet();}
  else if(sh.getLastRow()===0){sh.getRange(1,1,1,headers.length).setValues([headers]);}
  return sh;
}

/**
 * Dashboard bootstrap: return all dashboard-required datasets in one authenticated
 * request. This avoids 8-12 separate mobile round trips and repeated Central Master
 * permission checks after login. Sensitive modules remain role-filtered server-side.
 */
function sheetObjectsTail_(sh,limit) {
  if(!sh)return [];
  const last=sh.getLastRow();
  if(last<2)return [];
  const count=Math.max(1,Math.min(Number(limit)||500,last-1));
  const start=Math.max(2,last-count+1);
  return sheetObjectsRange_(sh,start,last-start+1);
}

/**
 * Dashboard bootstrap. Frequently changing, append-only modules are bounded to
 * a practical recent window; invoices/properties/ownership remain complete so
 * outstanding and ownership-sensitive figures are not silently truncated.
 * A short role-scoped cache removes duplicate full dashboard reads during rapid
 * navigation/reload. Cache entries are bypassed automatically when too large.
 */

/** V6.0.4 role-aware dashboard endpoint. Role is derived from authenticated session only. */
function getRoleDashboardData_(session, body) {
  enterRequestContext_();
  try {
    const started=Date.now();
    const role=normalizeRole_(session.role)||String(session.role||"").trim();
    const allowed=["Admin","Committee","Accountant","Resident"];
    if(!allowed.includes(role)) throw new Error("Unsupported authenticated role for dashboard.");
    session.role=role;
    const result=getDashboardData_(session,body||{});
    console.info("ABAS_ROLE_DASHBOARD_TIMING",JSON.stringify({role:role,elapsedMs:Date.now()-started}));
    return result;
  } finally {
    exitRequestContext_();
  }
}

function dashboardCacheVersion_(societyCode) {
  const key = "DASH_VER_" + sha256_(String(societyCode || "").trim().toUpperCase());
  return String(CacheService.getScriptCache().get(key) || "0");
}
function bumpDashboardCacheVersion_(societyCode) {
  invalidateSocietyDataCaches_(societyCode);
}
const RESIDENT_PERMISSION_ALIASES_ = {
  properties: ["Properties & Residents", "My Flat", "Payment History", "Fund Inflow", "My Bills", "Pay Now", "Resident Portal"],
  owners: ["Owner Management", "My Flat", "Payment History", "Fund Inflow", "My Bills", "Resident Portal"],
  ownershipHistory: ["Ownership History", "My Flat", "Payment History", "Fund Inflow", "My Bills", "Resident Portal"],
  tenants: ["Tenant Management", "My Flat", "Resident Portal"],
  propertyUtilityDetails: ["Properties & Residents", "My Flat", "Resident Portal"],
  invoices: ["Maintenance & Invoices", "My Bills", "Pay Now", "Payment History", "Fund Inflow", "Resident Portal"],
  receipts: ["Payments", "Fund Inflow", "Payment History", "Pay Now", "My Bills", "Resident Portal"],
  billWiseDetails: ["Bill Wise Details", "Payments", "Fund Inflow", "My Bills", "Payment History", "Pay Now", "Resident Portal"],
  activityRequests: ["Activity Requests", "Resident Portal"],
  notices: ["Notices", "Notices & Gallery", "Resident Portal"],
  gallery: ["Gallery", "Notices & Gallery", "Resident Portal"],
  galleryPhotos: ["Gallery", "Notices & Gallery", "Resident Portal"],
  financialYears: ["Financial Year Management", "My Bills", "Pay Now", "Payment History", "Fund Inflow", "Maintenance & Invoices", "Resident Portal"]
};
function hasModuleReadPermission_(session, key, effectiveRole) {
  const role = effectiveRole || session.role;
  const actualRole = session.actualRole || session.role;
  if (key === "rolePermissions") {
    return actualRole === "Admin" && rolePermission_(session, "Role Permission Management", "Can_View", "Admin");
  }
  if (key === "bankAccounts" && !["Admin", "Accountant"].includes(String(role))) {
    return false;
  }
  if (key === "auditLogs" && !["Admin", "Accountant"].includes(String(role))) {
    return false;
  }
  const moduleName = PERMISSION_MODULE_MAP_[key];
  if (!moduleName) return false;
  if (rolePermission_(session, moduleName, "Can_View", effectiveRole)) return true;
  if ((key === "expenses" || key === "expenseCategories") && (rolePermission_(session, "Expenses Register", "Can_View", effectiveRole) || rolePermission_(session, "Expense Register", "Can_View", effectiveRole))) return true;
  if (key === "receipts" && rolePermission_(session, "Fund Inflow", "Can_View", effectiveRole)) return true;
  if (effectiveRole !== "Resident") {
    const rows = rolePermissionRows_(session);
    const hasExplicitFor = (mod) => rows.some(r => String(r.Role||"").trim().toLowerCase() === String(role).trim().toLowerCase() && String(r.Module_Name||"").trim().toLowerCase() === mod.toLowerCase());
    const hasReportOrMaintView =
      rolePermission_(session, "Reports", "Can_View", effectiveRole) ||
      rolePermission_(session, "Maintenance & Invoices", "Can_View", effectiveRole);
    const reportCalculationKeys = ["invoices", "receipts", "billWiseDetails", "rates", "financialYears", "properties", "owners", "ownershipHistory"];
    if (hasReportOrMaintView && reportCalculationKeys.indexOf(key) >= 0) {
      return true;
    }
    if (key === "billWiseDetails") {
      if (rolePermission_(session, "Payments", "Can_View", effectiveRole)
        || rolePermission_(session, "Fund Inflow", "Can_View", effectiveRole)) {
        return true;
      }
    }
    if (key === "ownershipHistory" && !hasExplicitFor("Ownership History")) {
      if (rolePermission_(session, "Properties & Residents", "Can_View", effectiveRole)) {
        return true;
      }
    }
  }
  if (effectiveRole === "Resident") {
    const aliases = RESIDENT_PERMISSION_ALIASES_[key] || [];
    for (let i = 0; i < aliases.length; i++) {
      if (rolePermission_(session, aliases[i], "Can_View", "Resident")) return true;
    }
  }
  return false;
}

function resolveActiveFinancialYear_(ss, societyCode, preYears, bypassCache) {
  let years = Array.isArray(preYears) ? preYears : [];
  if (!years.length && ss) {
    const sh = ss.getSheetByName("Financial Year Master");
    if (sh) {
      years = cachedMasterSheetObjects_(ss, societyCode, "Financial Year Master", Boolean(bypassCache));
    }
  }
  if (!years.length) return null;
  const today = fundTodayKey_();
  const isTrue = v => ["true", "1", "yes"].includes(String(v == null ? "" : v).trim().toLowerCase());
  const fyStatusOf = x => String(x.FY_Status || x.Status || "").trim().toLowerCase();
  const fy = years.find(x => isTrue(x.Is_Current) && fyStatusOf(x) !== "closed")
    || years.find(x => fyStatusOf(x) === "active")
    || years.find(x => isTrue(x.Is_Current))
    || years.find(x => {
      const s = fundDateKey_(x.Start_Date);
      const e = fundDateKey_(x.End_Date);
      return Boolean(s && e && s <= today && e >= today && fyStatusOf(x) !== "closed");
    })
    || years.find(x => {
      const s = fundDateKey_(x.Start_Date);
      const e = fundDateKey_(x.End_Date);
      return Boolean(s && e && s <= today && e >= today);
    })
    || years.slice().sort((a, b) => fundDateKey_(b.Start_Date).localeCompare(fundDateKey_(a.Start_Date)))[0];
  if (!fy) return null;
  const startDate = fundDateKey_(fy.Start_Date);
  const endDate = fundDateKey_(fy.End_Date);
  const fyId = String(fy.FY_ID || "").trim();
  const fyName = String(fy.FY_Name || fyId || "").trim();
  return { fy, fyId, fyName, startDate, endDate };
}

function residentFinancialRecordDateKey_(key, row) {
  if (!row) return "";
  if (key === "invoices") {
    return fundDateKey_(rowField_(row, ["Billing_Date", "BillingDate", "Bill_Period_From", "Created_At"]));
  }
  if (key === "receipts") {
    return fundDateKey_(rowField_(row, ["Date_Of_Received", "Date_of_Received", "Date_Of_Receipt", "Receipt_Date", "Received_Date", "Created_At"]));
  }
  if (key === "billWiseDetails") {
    return fundDateKey_(rowField_(row, ["Allocation_Date", "AllocationDate", "Allocated_Date", "Created_At"]));
  }
  return "";
}

function isDateKeyInFy_(dateKey, activeFy) {
  if (!activeFy || (!activeFy.startDate && !activeFy.endDate)) return true;
  if (!dateKey) return false;
  if (activeFy.startDate && dateKey < activeFy.startDate) return false;
  if (activeFy.endDate && dateKey > activeFy.endDate) return false;
  return true;
}

function filterResidentRecordsByActiveFy_(key, rows, activeFy, activeInvoices, activeReceipts) {
  const list = Array.isArray(rows) ? rows : [];
  if (!activeFy || (!activeFy.startDate && !activeFy.endDate)) return list;
  if (key === "invoices" || key === "receipts") {
    return list.filter(r => isDateKeyInFy_(residentFinancialRecordDateKey_(key, r), activeFy));
  }
  if (key === "billWiseDetails") {
    const norm = v => String(v == null ? "" : v).trim().toUpperCase();
    const activeTxnSet = new Set();
    const activeRecNoSet = new Set();
    (activeReceipts || []).forEach(r => {
      const txnId = norm(rowField_(r, ["Transaction_ID", "TransactionID", "Txn_ID"]));
      const recNo = norm(rowField_(r, ["Receipt_Number", "Receipt_No", "ReceiptNo"]));
      if (txnId) activeTxnSet.add(txnId);
      if (recNo) activeRecNoSet.add(recNo);
    });
    const activeInvIdSet = new Set();
    const activeInvNumSet = new Set();
    (activeInvoices || []).forEach(inv => {
      const invId = norm(rowField_(inv, ["InvoiceID", "Invoice_ID"]));
      const invNum = norm(rowField_(inv, ["Invoice_Number", "Invoice_No"]));
      if (invId) activeInvIdSet.add(invId);
      if (invNum) activeInvNumSet.add(invNum);
    });
    return list.filter(b => {
      const txnId = norm(rowField_(b, ["Transaction_ID", "TransactionID", "Txn_ID"]));
      const recNo = norm(rowField_(b, ["Receipt_Number", "Receipt_No", "ReceiptNo"]));
      const invId = norm(rowField_(b, ["InvoiceID", "Invoice_ID"]));
      const invNum = norm(rowField_(b, ["Invoice_Number", "Invoice_No"]));
      if (txnId && activeTxnSet.has(txnId)) return true;
      if (recNo && activeRecNoSet.has(recNo)) return true;
      if (txnId && activeRecNoSet.has(txnId)) return true;
      if (invId && activeInvIdSet.has(invId)) return true;
      if (invNum && activeInvNumSet.has(invNum)) return true;
      if (!txnId && !invId && !invNum) {
        return isDateKeyInFy_(residentFinancialRecordDateKey_("billWiseDetails", b), activeFy);
      }
      return false;
    });
  }
  return list;
}

function computeResidentFinancialSummary_(allInvoices, allReceipts, allAllocations, activeFy) {
  const invoicesList = Array.isArray(allInvoices) ? allInvoices : [];
  const receiptsList = Array.isArray(allReceipts) ? allReceipts : [];
  const allocList = Array.isArray(allAllocations) ? allAllocations : [];
  const todayKey = fundTodayKey_();
  const dueDetails = invoiceDueDetails_(invoicesList, receiptsList, allocList);

  let previousFyOutstanding = 0;
  let currentFyOutstanding = 0;
  let previousFyUnpaidCount = 0;
  let currentFyUnpaidCount = 0;
  let overdueCount = 0;
  let activeFyTotalBilled = 0;
  let activeFyPaidAgainstBills = 0;
  let activeFyInvoiceCount = 0;
  let earliestDueKey = "";
  let nextDueDate = "";
  const unpaidPreviousFyInvoices = [];
  const prevInvoicesOnly = [];

  dueDetails.forEach(item => {
    const invDateKey = residentFinancialRecordDateKey_("invoices", item.inv);
    const inActive = isDateKeyInFy_(invDateKey, activeFy);
    if (!item.excluded) {
      if (inActive) {
        activeFyInvoiceCount++;
        activeFyTotalBilled = fundMoney_(activeFyTotalBilled + item.net);
        activeFyPaidAgainstBills = fundMoney_(activeFyPaidAgainstBills + item.paid);
        currentFyOutstanding = fundMoney_(currentFyOutstanding + item.due);
        if (item.due > 0) currentFyUnpaidCount++;
      } else {
        prevInvoicesOnly.push(item.inv);
        previousFyOutstanding = fundMoney_(previousFyOutstanding + item.due);
        if (item.due > 0) {
          previousFyUnpaidCount++;
          const dueKey = fundDateKey_(item.inv.Due_Date);
          const derivedStatus = item.paid > 0
            ? "Partially Paid"
            : (dueKey && dueKey < todayKey ? "Overdue" : (item.inv.Invoice_Status || "Unpaid"));
          unpaidPreviousFyInvoices.push(Object.assign({}, item.inv, {
            Paid_Amount: item.paid,
            Outstanding_Amount: item.due,
            Calculated_Outstanding: item.due,
            Invoice_Status: derivedStatus
          }));
        }
      }
      if (item.due > 0) {
        const dueKey = fundDateKey_(item.inv.Due_Date);
        if (dueKey && dueKey < todayKey) overdueCount++;
        if (dueKey && (!earliestDueKey || dueKey < earliestDueKey)) {
          earliestDueKey = dueKey;
          nextDueDate = String(item.inv.Due_Date || dueKey);
        } else if (!dueKey && !nextDueDate && item.inv.Due_Date) {
          nextDueDate = String(item.inv.Due_Date);
        }
      }
    }
  });

  // Compute unpaid balance of prior-FY invoices BEFORE Active FY receipts (for Statement of Account Opening Balance).
  const nonActiveReceipts = activeFy
    ? receiptsList.filter(r => !isDateKeyInFy_(residentFinancialRecordDateKey_("receipts", r), activeFy))
    : [];
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const nonActiveTxnSet = new Set(nonActiveReceipts.map(r => norm(rowField_(r, ["Transaction_ID", "TransactionID", "Txn_ID"]))).filter(Boolean));
  const nonActiveAllocs = activeFy
    ? allocList.filter(b => {
        const txnId = norm(rowField_(b, ["Transaction_ID", "TransactionID", "Txn_ID"]));
        if (txnId && nonActiveTxnSet.has(txnId)) return true;
        if (!txnId) {
          const dk = residentFinancialRecordDateKey_("billWiseDetails", b);
          return dk && !isDateKeyInFy_(dk, activeFy);
        }
        return false;
      })
    : [];
  const previousFyOpeningUnpaid = fundMoney_(
    invoiceDueDetails_(prevInvoicesOnly, nonActiveReceipts, nonActiveAllocs)
      .reduce((sum, item) => sum + (item.excluded ? 0 : item.due), 0)
  );

  const activeReceipts = filterResidentRecordsByActiveFy_("receipts", receiptsList, activeFy);
  let activeFyConfirmedReceiptsCount = 0;
  let activeFyConfirmedReceivedTotal = 0;
  let activeFyPendingVerificationCount = 0;
  let activeFyPendingVerificationAmount = 0;
  let activeFyAdvanceCreditTotal = 0;
  activeReceipts.forEach(r => {
    const st = String(r.Receipt_Status || r.Status || "").trim().toLowerCase();
    const amt = Math.max(0, fundMoney_(r.Received_Amount));
    if (st === "confirmed") {
      activeFyConfirmedReceiptsCount++;
      activeFyConfirmedReceivedTotal = fundMoney_(activeFyConfirmedReceivedTotal + amt);
      activeFyAdvanceCreditTotal = fundMoney_(activeFyAdvanceCreditTotal + Math.max(0, fundMoney_(r.Unallocated_Amount)));
    } else if (st === "pending verification") {
      activeFyPendingVerificationCount++;
      activeFyPendingVerificationAmount = fundMoney_(activeFyPendingVerificationAmount + amt);
    }
  });

  const totalOutstanding = fundMoney_(previousFyOutstanding + currentFyOutstanding);
  return {
    activeFyId: activeFy ? activeFy.fyId : "",
    activeFyName: activeFy ? activeFy.fyName : "",
    activeFyStartDate: activeFy ? activeFy.startDate : "",
    activeFyEndDate: activeFy ? activeFy.endDate : "",
    previousFyOutstanding: previousFyOutstanding,
    previousFyOpeningUnpaid: previousFyOpeningUnpaid,
    currentFyOutstanding: currentFyOutstanding,
    totalOutstanding: totalOutstanding,
    previousFyUnpaidCount: previousFyUnpaidCount,
    currentFyUnpaidCount: currentFyUnpaidCount,
    unpaidOrPartialCount: previousFyUnpaidCount + currentFyUnpaidCount,
    overdueCount: overdueCount,
    nextDueDate: nextDueDate,
    activeFyInvoiceCount: activeFyInvoiceCount,
    activeFyTotalBilled: activeFyTotalBilled,
    activeFyPaidAgainstBills: activeFyPaidAgainstBills,
    activeFyReceiptsCount: activeReceipts.length,
    activeFyConfirmedReceiptsCount: activeFyConfirmedReceiptsCount,
    activeFyConfirmedReceivedTotal: activeFyConfirmedReceivedTotal,
    activeFyPendingVerificationCount: activeFyPendingVerificationCount,
    activeFyPendingVerificationAmount: activeFyPendingVerificationAmount,
    activeFyAdvanceCreditTotal: activeFyAdvanceCreditTotal,
    unpaidPreviousFyInvoices: unpaidPreviousFyInvoices
  };
}

function getDashboardData_(session,body) {
  enterRequestContext_();
  try {
    const viewSession=resolveViewSession_(session,body||{});
    const role = String(viewSession.role || "Resident");
    const ss = openSsCached_(session.databaseId);
    if (role === "Resident" && !viewSession.adminResidentPreview) {
      validateResidentOwnershipMapping_(viewSession, ss);
    }
    const bypassCache = Boolean(body && body.refresh);
    const cache=CacheService.getScriptCache();
    const cacheVer=dashboardCacheVersion_(session.societyCode);
    const cacheKey="DASH_"+cacheVer+"_"+sha256_(String(session.societyCode)+"|"+role+"|"+String(viewSession.propertyId||"")+"|"+String(viewSession.ownershipId||"")+"|"+String(viewSession.ownerId||"")+"|"+Boolean(viewSession.isPreview));
    if(!bypassCache){
      const cached=cacheGetChunked_(cache,cacheKey);
      if(cached){try{return json_(JSON.parse(cached));}catch(e){cache.remove(cacheKey);}}
    }
    let keys = role === "Resident"
      ? ["properties","owners","ownershipHistory","tenants","financialYears","invoices","receipts","billWiseDetails","activityRequests","notices","gallery","galleryPhotos","propertyUtilityDetails"]
      : ["properties","owners","ownershipHistory","tenants","rates","financialYears","invoices","receipts","billWiseDetails",
         ...(role === "Admin" || role === "Committee" || role === "Accountant" ? ["activityRequests","expenses","expenseCategories"] : []),
         "notices","gallery","galleryPhotos","preventiveMaintenance",
         ...(role === "Admin" || role === "Accountant" ? ["bankAccounts"] : [])];
    const recentLimits={activityRequests:250,notices:150,gallery:30,galleryPhotos:200,preventiveMaintenance:250};
    const data = {};
    keys=keys.filter(function(key){
      const granted=hasModuleReadPermission_(viewSession,key,role);
      if(!granted) console.warn("ABAS_PERMISSION_AUDIT",JSON.stringify({role:role,module:key,permission:"Can_View",result:"DENIED",reason:"Role permission not granted",societyCode:session.societyCode||""}));
      return granted;
    });
    keys.forEach(function(key) {
      authorizeModuleRead_(viewSession, key, role);
      const sheetName = MODULE_SHEETS[key];
      const aliases = key === "invoices" ? ["Invoice_Register","Invoice Register"] : key === "galleryPhotos" ? ["Gallery_Photos","Gallery Photos"] : [sheetName];
      let sh = null;
      for (let i = 0; i < aliases.length; i++) {
        sh = ss.getSheetByName(aliases[i]);
        if (sh) break;
      }
      if (!sh) { data[key] = []; return; }
      let rows;
      if(role==="Resident") {
        rows=residentModuleRecords_(viewSession,key,ss,sh);
        if(recentLimits[key]) rows=rows.slice(-recentLimits[key]);
      } else if(MASTER_CACHE_MODULES_[key]) {
        rows=cachedMasterSheetObjects_(ss, session.societyCode, sh.getName(), bypassCache);
      } else {
        rows=recentLimits[key]?sheetObjectsTail_(sh,recentLimits[key]):sheetObjects_(sh);
      }
      if (key === "receipts") rows = enrichReceiptCreatorNames_(ss, session.societyCode, rows, ["Admin", "Accountant"].includes(role));
      if (key === "invoices") rows = enrichInvoiceUserNames_(ss, session.societyCode, rows);
      data[key] = rows;
    });

    // Build unified rolePermissions, society metadata, summary KPIs, and fund balance summary using already-read arrays.
    const actualSessionRole = normalizeRole_(session.role) || String(session.role || "").trim();
    const allPerms = rolePermissionRows_(session, bypassCache);
    const allowedPermRoles = actualSessionRole === "Admin"
      ? ["Admin", "Accountant", "Committee", "Resident"]
      : actualSessionRole === "Resident"
      ? ["Resident"]
      : [actualSessionRole, "Resident"];
    const scopedPermissions = allPerms
      .filter(r => allowedPermRoles.includes(normalizeRole_(r.Role) || String(r.Role || "").trim()))
      .map(r => Object.assign({}, r, { Role: normalizeRole_(r.Role) || String(r.Role || "").trim() }));

    const sumProps = Array.isArray(data.properties) ? data.properties : [];
    const allInvoices = Array.isArray(data.invoices) ? data.invoices : [];
    const allReceipts = Array.isArray(data.receipts) ? data.receipts : [];
    const allBills = Array.isArray(data.billWiseDetails) ? data.billWiseDetails : [];
    const sumRequests = Array.isArray(data.activityRequests) ? data.activityRequests : [];

    let activeFinancialYearMeta = null;
    let residentFinancialSummary = null;
    if (role === "Resident") {
      const activeFy = resolveActiveFinancialYear_(ss, session.societyCode, data.financialYears, bypassCache);
      if (activeFy) {
        activeFinancialYearMeta = {
          fyId: activeFy.fyId,
          fyName: activeFy.fyName,
          startDate: activeFy.startDate,
          endDate: activeFy.endDate
        };
      }
      residentFinancialSummary = computeResidentFinancialSummary_(allInvoices, allReceipts, allBills, activeFy);
      if (Array.isArray(data.invoices)) {
        data.invoices = filterResidentRecordsByActiveFy_("invoices", allInvoices, activeFy);
      }
      if (Array.isArray(data.receipts)) {
        data.receipts = filterResidentRecordsByActiveFy_("receipts", allReceipts, activeFy);
      }
      if (Array.isArray(data.billWiseDetails)) {
        data.billWiseDetails = enrichBillAllocationInvoiceMeta_(
          ss,
          filterResidentRecordsByActiveFy_("billWiseDetails", allBills, activeFy, data.invoices || [], data.receipts || []),
          allInvoices
        );
      }
    }
    if (role !== "Resident" && Array.isArray(data.billWiseDetails)) {
      data.billWiseDetails = enrichBillAllocationInvoiceMeta_(ss, data.billWiseDetails, allInvoices);
    }

    const sumInvoices = Array.isArray(data.invoices) ? data.invoices : [];
    const sumReceipts = Array.isArray(data.receipts) ? data.receipts : [];
    const sumBills = Array.isArray(data.billWiseDetails) ? data.billWiseDetails : [];
    const paidReceipts = sumReceipts.filter(r => String(r.Receipt_Status || r.Status || "").trim().toLowerCase() === "confirmed");
    const outstanding = role === "Resident" && residentFinancialSummary
      ? residentFinancialSummary.totalOutstanding
      : invoiceDueDetails_(sumInvoices, sumReceipts, sumBills).reduce((sum, item) => sum + (item.excluded ? 0 : item.due), 0);
    const summary = {
      totalProperties: sumProps.length,
      occupiedProperties: sumProps.filter(r => String(r.Occupancy_Status || "").trim().toLowerCase() !== "vacant").length,
      totalInvoices: sumInvoices.length,
      confirmedReceipts: paidReceipts.length,
      confirmedCollection: fundMoney_(paidReceipts.reduce((s, r) => s + Math.max(0, fundMoney_(r.Received_Amount)), 0)),
      outstandingMaintenance: fundMoney_(outstanding),
      pendingRequests: sumRequests.filter(r => String(r.Request_Status || "").trim().toLowerCase() === "pending").length,
      recentActivity: sumRequests.slice(-5).reverse()
    };

    let fundBalanceSummary = null;
    if (["Admin", "Accountant", "Committee"].includes(role) && rolePermission_(viewSession, "Reports", "Can_View", role)) {
      try {
        fundBalanceSummary = computeFundBalanceSummaryData_(
          ss,
          session.societyCode,
          data.financialYears,
          sumReceipts,
          data.expenses,
          data.bankAccounts
        );
      } catch (e) {}
    }

    const payload={
      status:"success",
      data:data,
      role:actualSessionRole,
      rolePermissions:scopedPermissions,
      society:liveSocietyPublic_(viewSession),
      summary:summary,
      ...(activeFinancialYearMeta ? { activeFinancialYear: activeFinancialYearMeta } : {}),
      ...(residentFinancialSummary ? { residentFinancialSummary: residentFinancialSummary } : {}),
      ...(fundBalanceSummary ? { fundBalanceSummary: fundBalanceSummary } : {}),
      generatedAt:new Date().toISOString(),
      source:"live-google-sheets",
      cache:"30-second role-scoped"
    };
    const serialized=JSON.stringify(payload);
    cachePutChunked_(cache, cacheKey, serialized, 30);
    return json_(payload);
  } finally {
    exitRequestContext_();
  }
}

function getDashboardSummary_(session, body) {
  enterRequestContext_();
  try {
    const viewSession = resolveViewSession_(session, body || {});
    const ss = openSsCached_(viewSession.databaseId);
    if (viewSession.role === "Resident" && !viewSession.adminResidentPreview) {
      validateResidentOwnershipMapping_(viewSession, ss);
    }
    const cache=CacheService.getScriptCache();
    const cacheVer=dashboardCacheVersion_(viewSession.societyCode);
    const cacheKey="DASH_SUM_"+cacheVer+"_"+sha256_(String(viewSession.societyCode)+"|"+String(viewSession.role||"")+"|"+String(viewSession.propertyId||"")+"|"+String(viewSession.ownershipId||"")+"|"+Boolean(viewSession.isPreview));
    if(!(body&&body.refresh)){
      const cached=cacheGetChunked_(cache,cacheKey);
      if(cached){try{return json_(JSON.parse(cached));}catch(e){cache.remove(cacheKey);}}
    }
    const read = name => {
      if (MASTER_SHEET_SET_ && MASTER_SHEET_SET_.has(name)) {
        return cachedMasterSheetObjects_(ss, viewSession.societyCode, name, Boolean(body && body.refresh));
      }
      const aliases={"Invoice_Register":["Invoice_Register","Invoice Register"]};
      const list=aliases[name]||[name];
      for(let i=0;i<list.length;i++){const sh=ss.getSheetByName(list[i]);if(sh)return sheetObjects_(sh);}
      return [];
    };
    const properties = hasModuleReadPermission_(viewSession,"properties",viewSession.role)?(viewSession.role==="Resident"?residentModuleRecords_(viewSession,"properties",ss,ss.getSheetByName("Property Master")):cachedMasterSheetObjects_(ss,viewSession.societyCode,"Property Master",Boolean(body&&body.refresh))):[];
    const invoiceSheet=ss.getSheetByName("Invoice_Register")||ss.getSheetByName("Invoice Register");
    const invoices = hasModuleReadPermission_(viewSession,"invoices",viewSession.role)?(viewSession.role==="Resident"?residentModuleRecords_(viewSession,"invoices",ss,invoiceSheet):read("Invoice_Register")):[];
    const receiptSheet=ss.getSheetByName("Fund Inflow Register"),requestSheet=ss.getSheetByName("Activity Request Register");
    const receipts = hasModuleReadPermission_(viewSession,"receipts",viewSession.role)?(viewSession.role==="Resident"?residentModuleRecords_(viewSession,"receipts",ss,receiptSheet):read("Fund Inflow Register")):[];
    const requests = hasModuleReadPermission_(viewSession,"activityRequests",viewSession.role)?(viewSession.role==="Resident"?residentModuleRecords_(viewSession,"activityRequests",ss,requestSheet):read("Activity Request Register")):[];
    const billWiseRows = hasModuleReadPermission_(viewSession,"billWiseDetails",viewSession.role)?(viewSession.role==="Resident"?residentModuleRecords_(viewSession,"billWiseDetails",ss,ss.getSheetByName("Bill Wise Details")):read("Bill Wise Details")):[];
    let activeFinancialYearMeta = null;
    let residentFinancialSummary = null;
    let summaryInvoices = invoices;
    let summaryReceipts = receipts;
    if (viewSession.role === "Resident") {
      const activeFy = resolveActiveFinancialYear_(ss, viewSession.societyCode, null, Boolean(body && body.refresh));
      if (activeFy) {
        activeFinancialYearMeta = {
          fyId: activeFy.fyId,
          fyName: activeFy.fyName,
          startDate: activeFy.startDate,
          endDate: activeFy.endDate
        };
      }
      residentFinancialSummary = computeResidentFinancialSummary_(invoices, receipts, billWiseRows, activeFy);
      summaryInvoices = filterResidentRecordsByActiveFy_("invoices", invoices, activeFy);
      summaryReceipts = filterResidentRecordsByActiveFy_("receipts", receipts, activeFy);
    }
    const paid = summaryReceipts.filter(r => String(r.Receipt_Status || r.Status || "").trim().toLowerCase() === "confirmed");
    const outstanding = viewSession.role === "Resident" && residentFinancialSummary
      ? residentFinancialSummary.totalOutstanding
      : invoiceDueDetails_(invoices, receipts, billWiseRows).reduce((sum,item) => sum + (item.excluded ? 0 : item.due), 0);
    const payload={
      status:"success",
      society:liveSocietyPublic_(viewSession),
      ...(activeFinancialYearMeta ? { activeFinancialYear: activeFinancialYearMeta } : {}),
      ...(residentFinancialSummary ? { residentFinancialSummary: residentFinancialSummary } : {}),
      summary:{totalProperties:properties.length,occupiedProperties:properties.filter(r=>String(r.Occupancy_Status||"").trim().toLowerCase()!=="vacant").length,totalInvoices:summaryInvoices.length,confirmedReceipts:paid.length,confirmedCollection:fundMoney_(paid.reduce((s,r)=>s+Math.max(0,fundMoney_(r.Received_Amount)),0)),outstandingMaintenance:fundMoney_(outstanding),pendingRequests:requests.filter(r=>String(r.Request_Status||"").trim().toLowerCase()==="pending").length,recentActivity:requests.slice(-5).reverse()}
    };
    cachePutChunked_(cache,cacheKey,JSON.stringify(payload),30);
    return json_(payload);
  } finally {
    exitRequestContext_();
  }
}

const PERMISSION_MODULE_MAP_ = {
  properties:"Properties & Residents", owners:"Owner Management", ownershipHistory:"Ownership History", tenants:"Tenant Management",
  rates:"Maintenance & Invoices", invoices:"Maintenance & Invoices", receipts:"Payments", billWiseDetails:"Bill Wise Details",
  expenses:"Expenses", expenseCategories:"Expenses", bankAccounts:"Bank Accounts", activityRequests:"Activity Requests",
  notices:"Notices", gallery:"Gallery", galleryPhotos:"Gallery", preventiveMaintenance:"Preventive Maintenance", ratePropertyMapping:"Maintenance & Invoices",
  propertyUtilityDetails:"Properties & Residents", financialYears:"Financial Year Management", accountHeads:"Account Heads",
  auditLogs:"Audit Log", rolePermissions:"Role Permission Management"
};
const ROLE_PERMISSION_HEADERS_=["Permission_ID","Role","Module_Name","Can_View","Can_Create","Can_Edit","Can_Delete","Can_Approve","Remarks"];
const ROLE_PERMISSION_MODULES_=["Dashboard","Properties & Residents","Owner Management","Ownership History","Tenant Management","Maintenance & Invoices","Payments","Fund Inflow","Bill Wise Details","Expenses","Expenses Register","Activity Requests","Notices","Gallery","Preventive Maintenance","Reports","Financial Year Management","Account Heads","Bank Accounts","User Management","Role Permission Management","Settings","Audit Log","Financial Transactions","My Flat","My Bills","Pay Now","Payment History","Notices & Gallery","Resident Portal"];
function ensureRolePermissionSheet_(ss){
  let sh=ss.getSheetByName("Role_Permission");
  let dirty=false;
  if(!sh){sh=ss.insertSheet("Role_Permission");sh.getRange(1,1,1,ROLE_PERMISSION_HEADERS_.length).setValues([ROLE_PERMISSION_HEADERS_]);dirty=true;}
  if(sh.getLastColumn()===0){sh.getRange(1,1,1,ROLE_PERMISSION_HEADERS_.length).setValues([ROLE_PERMISSION_HEADERS_]);dirty=true;}
  if(dirty)invalidateExecSheetCache_(sh);
  const headers=headerMap_(sh);
  let headerAdded=false;
  ROLE_PERMISSION_HEADERS_.forEach(h=>{if(headers.indexOf(h)<0){sh.getRange(1,sh.getLastColumn()+1).setValue(h);headerAdded=true;}});
  if(headerAdded)invalidateExecSheetCache_(sh);
  if(sh.getLastRow()<=1){
    seedRolePermissionDefaults_(sh);
    invalidateExecSheetCache_(sh);
  }else{
    seedMissingRolesPermissions_(sh);
  }
  return sh;
}
function seedRolePermissionDefaults_(sh){
  const rows=[];let n=1;
  const defaultMap={
    Admin:ROLE_PERMISSION_MODULES_,
    Committee:["Dashboard","Properties & Residents","Owner Management","Ownership History","Tenant Management","Maintenance & Invoices","Payments","Bill Wise Details","Activity Requests","Expenses","Reports","Financial Year Management","Account Heads","Notices","Gallery","Preventive Maintenance","Resident Portal","My Flat","My Bills","Pay Now","Payment History","Notices & Gallery"],
    Accountant:["Dashboard","Properties & Residents","Owner Management","Ownership History","Maintenance & Invoices","Payments","Fund Inflow","Bill Wise Details","Expenses","Reports","Financial Year Management","Account Heads","Bank Accounts","Financial Transactions","Resident Portal","My Flat","My Bills","Pay Now","Payment History","Activity Requests","Notices","Gallery","Notices & Gallery"],
    Resident:["Dashboard","Resident Portal","Properties & Residents","Owner Management","Ownership History","Maintenance & Invoices","Payments","Bill Wise Details","My Flat","My Bills","Pay Now","Payment History","Activity Requests","Notices","Gallery","Notices & Gallery"]
  };
  function perms(role,module){
    if(role==="Admin")return {Can_View:true,Can_Create:true,Can_Edit:true,Can_Delete:module!=="Audit Log",Can_Approve:true};
    if(role==="Committee")return {Can_View:true,Can_Create:module==="Activity Requests",Can_Edit:module==="Activity Requests",Can_Delete:false,Can_Approve:["Activity Requests","Expenses"].includes(module)};
    if(role==="Accountant")return {Can_View:true,Can_Create:["Payments","Fund Inflow","Expenses","Financial Transactions"].includes(module),Can_Edit:["Payments","Fund Inflow","Bill Wise Details","Expenses"].includes(module),Can_Delete:false,Can_Approve:["Payments"].includes(module)};
    return {Can_View:true,Can_Create:["Pay Now","Activity Requests"].includes(module),Can_Edit:["Activity Requests","My Flat"].includes(module),Can_Delete:false,Can_Approve:false};
  }
  Object.keys(defaultMap).forEach(role=>defaultMap[role].forEach(module=>{const a=perms(role,module);rows.push(["RP"+String(n++).padStart(5,"0"),role,module,a.Can_View,a.Can_Create,a.Can_Edit,a.Can_Delete,a.Can_Approve,"V6.0.0 starter permissions; Admin may customize per society"]);}));
  sh.getRange(2,1,rows.length,ROLE_PERMISSION_HEADERS_.length).setValues(rows);
}

function getMyPermissions_(session){
  const sessionRole=normalizeRole_(session.role)||String(session.role||"").trim();
  const rows=rolePermissionRows_(session),roles=sessionRole==="Admin"?["Admin","Accountant","Committee","Resident"]:sessionRole==="Resident"?["Resident"]:[sessionRole,"Resident"];
  const data=rows.filter(r=>roles.includes(normalizeRole_(r.Role)||String(r.Role||"").trim()))
    .map(r=>Object.assign({},r,{Role:normalizeRole_(r.Role)||String(r.Role||"").trim()}));
  return json_({status:"success",data,role:sessionRole});
}
function rolePermissionRows_(session, bypassCache){
  const cache=CacheService.getScriptCache(),ver=societyDataVersion_(session.societyCode),key="ROLE_PERMISSIONS_"+ver+"_"+sha256_(String(session.societyCode||""));
  if(!bypassCache){
    const cached=cache.get(key);if(cached){try{return JSON.parse(cached);}catch(e){cache.remove(key);}}
  }
  const ss=openSsCached_(session.databaseId),sh=ensureRolePermissionSheet_(ss),rows=sheetObjects_(sh);
  const json=JSON.stringify(rows);if(json.length<90000)cache.put(key,json,300);return rows;
}
function seedMissingRolesPermissions_(sh){
  const existing=sheetObjects_(sh);
  const configuredRoles=new Set(existing.map(r=>normalizeRole_(r.Role)).filter(Boolean));
  const missingRoles=["Admin","Committee","Accountant","Resident"].filter(role=>!configuredRoles.has(role));
  if(!missingRoles.length)return;
  const defaultMap={
    Admin:ROLE_PERMISSION_MODULES_,
    Committee:["Dashboard","Properties & Residents","Owner Management","Ownership History","Tenant Management","Maintenance & Invoices","Payments","Bill Wise Details","Activity Requests","Expenses","Reports","Financial Year Management","Account Heads","Notices","Gallery","Preventive Maintenance","Resident Portal","My Flat","My Bills","Pay Now","Payment History","Notices & Gallery"],
    Accountant:["Dashboard","Properties & Residents","Owner Management","Ownership History","Maintenance & Invoices","Payments","Fund Inflow","Bill Wise Details","Expenses","Reports","Financial Year Management","Account Heads","Bank Accounts","Financial Transactions","Resident Portal","My Flat","My Bills","Pay Now","Payment History","Activity Requests","Notices","Gallery","Notices & Gallery"],
    Resident:["Dashboard","Resident Portal","Properties & Residents","Owner Management","Ownership History","Maintenance & Invoices","Payments","Bill Wise Details","My Flat","My Bills","Pay Now","Payment History","Activity Requests","Notices","Gallery","Notices & Gallery"]
  };
  function perms(role,module){
    if(role==="Admin")return {Can_View:true,Can_Create:true,Can_Edit:true,Can_Delete:module!=="Audit Log",Can_Approve:true};
    if(role==="Committee")return {Can_View:true,Can_Create:module==="Activity Requests",Can_Edit:module==="Activity Requests",Can_Delete:false,Can_Approve:["Activity Requests","Expenses"].includes(module)};
    if(role==="Accountant")return {Can_View:true,Can_Create:["Payments","Fund Inflow","Expenses","Financial Transactions"].includes(module),Can_Edit:["Payments","Fund Inflow","Bill Wise Details","Expenses"].includes(module),Can_Delete:false,Can_Approve:["Payments"].includes(module)};
    return {Can_View:true,Can_Create:["Pay Now","Activity Requests"].includes(module),Can_Edit:["Activity Requests","My Flat"].includes(module),Can_Delete:false,Can_Approve:false};
  }
  const headers=headerMap_(sh);
  let seq=existing.length+1;
  const rows=[];
  missingRoles.forEach(role=>defaultMap[role].forEach(module=>{
    const a=perms(role,module);
    const obj={Permission_ID:"RP"+String(seq++).padStart(5,"0"),Role:role,Module_Name:module,Can_View:a.Can_View,Can_Create:a.Can_Create,Can_Edit:a.Can_Edit,Can_Delete:a.Can_Delete,Can_Approve:a.Can_Approve,Remarks:"V6.0.0 starter permissions; Admin may customize per society"};
    rows.push(headers.map(h=>Object.prototype.hasOwnProperty.call(obj,h)?obj[h]:""));
  }));
  if(rows.length){
    sh.getRange(sh.getLastRow()+1,1,rows.length,headers.length).setValues(rows);
    invalidateExecSheetCache_(sh);
  }
}
function clearRolePermissionCache_(societyCode){invalidateSocietyDataCaches_(societyCode,{permissions:true});}
function readRolePermissionFlag_(row,action){
  if(!row)return false;
  let val=row[action];
  if(val===undefined||val===null||String(val).trim()===""){
    const aliases={Can_View:"View",Can_Create:"Create",Can_Edit:"Edit",Can_Delete:"Delete",Can_Approve:"Approve"};
    const alt=aliases[action];
    if(alt)val=row[alt];
  }
  return val===true||String(val||"").trim().toLowerCase()==="true"||String(val||"").trim()==="1";
}
function rolePermission_(session,moduleName,action,effectiveRole){
  const role=effectiveRole||session.role,rows=rolePermissionRows_(session),row=rows.find(r=>String(r.Role||"").trim().toLowerCase()===String(role).trim().toLowerCase()&&String(r.Module_Name||"").trim().toLowerCase()===String(moduleName||"").trim().toLowerCase());
  return readRolePermissionFlag_(row,action);
}
function requirePermission_(session,moduleName,action,effectiveRole){
  if(!rolePermission_(session,moduleName,action,effectiveRole))throw new Error("Permission denied by Role_Permission configuration.");
}
function requireAdminActiveMode_(session,body){
  requireRole_(session,["Admin"]);
  const rawPreview=body&&body.previewRole?(normalizeRole_(body.previewRole)||String(body.previewRole).trim()):"";
  if((rawPreview&&rawPreview!=="Admin")||(body&&body.viewAsResident))throw new Error("Switch back to Admin view to perform Admin-only actions.");
}
function resolveViewSession_(session,body){
  const actualRole=normalizeRole_(session.role)||String(session.role||"").trim();
  const rawPreview=body&&body.previewRole?(normalizeRole_(body.previewRole)||String(body.previewRole).trim()):"";
  const viewAsResident=Boolean(body&&body.viewAsResident);
  if(rawPreview&&!["Admin","Accountant","Committee","Resident"].includes(rawPreview)){
    throw new Error("Unsupported preview role.");
  }
  let targetRole=actualRole;
  if(rawPreview){
    if(actualRole==="Admin"){
      targetRole=rawPreview;
    }else if(rawPreview===actualRole&&!viewAsResident){
      targetRole=actualRole;
    }else if((rawPreview==="Resident"||viewAsResident)&&["Committee","Accountant"].includes(actualRole)){
      targetRole="Resident";
    }else{
      throw new Error("Role preview is restricted to Admin accounts.");
    }
  }else if(viewAsResident){
    targetRole="Resident";
  }

  if(targetRole===actualRole&&!(viewAsResident&&["Committee","Accountant"].includes(actualRole))){
    return Object.assign({},session,{role:actualRole,actualRole:actualRole,isPreview:false});
  }

  if(actualRole==="Admin"){
    if(session.mappingConflict){
      throw new Error("User mapping conflict detected between Central and Society records. Contact your Society Admin.");
    }
    if(targetRole==="Accountant"||targetRole==="Committee"){
      return Object.assign({},session,{role:targetRole,actualRole:"Admin",isPreview:true});
    }
    if(targetRole==="Resident"){
      const requestedPropId=cleanText_(body&&body.previewPropertyId,80);
      const requestedOwnId=cleanText_(body&&body.previewOwnershipId,80);
      const ss=SpreadsheetApp.openById(session.databaseId);
      const propSheet=ss.getSheetByName("Property Master");
      const ownSheet=ss.getSheetByName("Ownership History");
      const propRows=propSheet?sheetObjects_(propSheet):[];
      const ownRows=ownSheet?sheetObjects_(ownSheet):[];
      const norm=v=>String(v==null?"":v).trim().toUpperCase();
      const currentOwns=ownRows.filter(x=>{
        const st=norm(rowField_(x,["Ownership_Status","Ownership Status"]));
        return st==="CURRENT"||st==="ACTIVE";
      });
      let propertyId="";
      if(requestedPropId){
        const matchedProp=propRows.find(p=>norm(rowField_(p,["PropertyID","Property_ID","Property ID"]))===norm(requestedPropId));
        if(!matchedProp)throw new Error("Selected preview property was not found.");
        propertyId=String(rowField_(matchedProp,["PropertyID","Property_ID","Property ID"])||"").trim();
      }else if(String(session.propertyId||"").trim()){
        propertyId=String(session.propertyId||"").trim();
      }else{
        const activeProps=propRows.filter(p=>String(p.Property_Status||"Active").trim().toLowerCase()==="active");
        const pool=activeProps.length?activeProps:propRows;
        const propWithOwn=pool.find(p=>currentOwns.some(o=>norm(rowField_(o,["PropertyID","Property_ID","Property ID"]))===norm(rowField_(p,["PropertyID","Property_ID","Property ID"]))));
        const chosen=propWithOwn||pool[0]||null;
        propertyId=chosen?String(rowField_(chosen,["PropertyID","Property_ID","Property ID"])||"").trim():"";
      }
      const propOwns=propertyId?currentOwns.filter(o=>norm(rowField_(o,["PropertyID","Property_ID","Property ID"]))===norm(propertyId)):[];
      let matchedOwn=null;
      if(requestedOwnId){
        matchedOwn=propOwns.find(o=>norm(rowField_(o,["Ownership_ID","OwnershipID","Ownership ID"]))===norm(requestedOwnId))||null;
      }else if(String(session.ownershipId||"").trim()){
        matchedOwn=propOwns.find(o=>norm(rowField_(o,["Ownership_ID","OwnershipID","Ownership ID"]))===norm(session.ownershipId))||propOwns[0]||null;
      }else{
        matchedOwn=propOwns[0]||null;
      }
      const ownershipId=matchedOwn?String(rowField_(matchedOwn,["Ownership_ID","OwnershipID","Ownership ID"])||"").trim():"";
      const ownerId=matchedOwn?String(rowField_(matchedOwn,["OwnerID","Owner_ID","Owner ID"])||"").trim():"";
      return Object.assign({},session,{
        role:"Resident",
        actualRole:"Admin",
        isPreview:true,
        adminResidentPreview:true,
        propertyId:propertyId,
        ownershipId:ownershipId,
        ownerId:ownerId
      });
    }
  }

  const resSess=residentViewSession_(session,true);
  return Object.assign({},resSess,{actualRole:actualRole,isPreview:true});
}
function residentViewSession_(session,viewAsResident){
  if(!viewAsResident)return session;
  if(!["Committee","Accountant"].includes(session.role))throw new Error("Resident preview is available only to Committee and Accountant accounts.");
  if(session.mappingConflict)throw new Error("User mapping conflict detected between Central and Society records. Contact your Society Admin.");
  const propertyId=String(session.propertyId||"").trim();
  const ownRows=propertyId?sheetObjects_(societySheet_(session,"Ownership History").sh).filter(x=>{
    const st=String(x.Ownership_Status||"").trim().toUpperCase();
    return String(x.PropertyID||"").trim().toUpperCase()===propertyId.toUpperCase()&&(st==="CURRENT"||st==="ACTIVE");
  }):[];
  let effectiveOwnershipId=String(session.ownershipId||"").trim();
  if(!effectiveOwnershipId&&propertyId){
    const matched=session.ownerId?ownRows.find(x=>String(x.OwnerID||"").trim().toUpperCase()===String(session.ownerId).trim().toUpperCase()):(ownRows.length===1?ownRows[0]:null);
    if(matched&&matched.Ownership_ID)effectiveOwnershipId=String(matched.Ownership_ID).trim();
  }
  if(!propertyId||!effectiveOwnershipId)throw new Error("Resident View requires both PropertyID and Ownership_ID linked to your user account.");
  const current=ownRows.find(x=>String(x.Ownership_ID||"").trim().toUpperCase()===effectiveOwnershipId.toUpperCase());
  if(!current)throw new Error("Your linked Ownership_ID is not current for the assigned property.");
  return Object.assign({},session,{role:"Resident",ownerId:String(current.OwnerID||session.ownerId||""),ownershipId:effectiveOwnershipId});
}
function authorizeModuleRead_(session,key,viewAsResidentOrRole){
  const actualRole=session.actualRole||session.role;
  if(key==="rolePermissions"){
    if(actualRole!=="Admin")throw new Error("Permission denied.");
    requirePermission_(session,"Role Permission Management","Can_View","Admin");
    return;
  }
  const moduleName=PERMISSION_MODULE_MAP_[key];if(!moduleName)throw new Error("Permission denied.");
  const effectiveRole=typeof viewAsResidentOrRole==="string"&&viewAsResidentOrRole?viewAsResidentOrRole:(viewAsResidentOrRole?"Resident":session.role);
  if(key==="bankAccounts"&&!["Admin","Accountant"].includes(String(effectiveRole)))throw new Error("Bank account details are restricted.");
  if(hasModuleReadPermission_(session,key,effectiveRole))return;
  requirePermission_(session,moduleName,"Can_View",effectiveRole);
}

function rowField_(row, aliases) {
  if (!row) return "";
  for (let i = 0; i < aliases.length; i++) {
    const k = aliases[i];
    if (Object.prototype.hasOwnProperty.call(row, k) && row[k] !== "" && row[k] !== undefined && row[k] !== null) {
      return row[k];
    }
  }
  return "";
}

function validateResidentOwnershipMapping_(session, ss) {
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const userId = String(session && session.userId || "").trim();
  if (!userId) throw new Error("Resident profile not found.");
  const propertyId = String(session && session.propertyId || "").trim();
  if (!propertyId) throw new Error("Your PropertyID is not assigned.");
  const ownershipId = String(session && session.ownershipId || "").trim();
  if (!ownershipId) throw new Error("Your Ownership_ID is not assigned.");
  const sessionOwnerId = String(session && session.ownerId || "").trim();
  const ownershipSheet = ss && ss.getSheetByName("Ownership History");
  if (!ownershipSheet) throw new Error("Required sheet is missing: Ownership History");
  const propRows = findRowsByHeaderValue_(ownershipSheet, "PropertyID", propertyId);
  const currentRows = propRows.filter(r => {
    const st = norm(rowField_(r, ["Ownership_Status", "Ownership Status"]));
    const rOwn = norm(rowField_(r, ["Ownership_ID", "OwnershipID", "Ownership ID"]));
    return (st === "CURRENT" || st === "ACTIVE") && rOwn === norm(ownershipId);
  });
  if (!currentRows.length) {
    console.warn("ABAS_RESIDENT_MAPPING_AUDIT", JSON.stringify({
      userId: userId,
      propertyId: propertyId,
      ownerId: sessionOwnerId,
      ownershipId: ownershipId,
      result: "DENIED",
      reason: "No matching current ownership mapping"
    }));
    throw new Error("Resident ownership mapping not found or inactive for your flat. Please contact your Society Admin.");
  }
  const verifiedOwnerIds = Array.from(new Set(
    currentRows.map(r => String(rowField_(r, ["OwnerID", "Owner_ID", "Owner ID"]) || "").trim()).filter(Boolean)
  ));
  if (sessionOwnerId && verifiedOwnerIds.length > 0 && !verifiedOwnerIds.some(id => norm(id) === norm(sessionOwnerId))) {
    console.warn("ABAS_RESIDENT_MAPPING_AUDIT", JSON.stringify({
      userId: userId,
      propertyId: propertyId,
      ownerId: sessionOwnerId,
      ownershipId: ownershipId,
      result: "DENIED",
      reason: "OwnerID mismatch against Ownership History"
    }));
    throw new Error("Resident OwnerID does not match your assigned Ownership History record. Please contact your Society Admin.");
  }
  console.info("ABAS_RESIDENT_MAPPING_AUDIT", JSON.stringify({
    userId: userId,
    propertyId: propertyId,
    ownerId: sessionOwnerId || verifiedOwnerIds[0] || "",
    verifiedOwnerCount: verifiedOwnerIds.length,
    ownershipId: ownershipId,
    result: "VALID"
  }));
  return currentRows;
}

function isInvalidLegacyAllocationRow_(row) {
  if (!row) return false;
  const invId = String(rowField_(row, ["InvoiceID", "Invoice_ID"]) || "").trim().toUpperCase();
  const invNum = String(rowField_(row, ["Invoice_Number", "Invoice_No"]) || "").trim().toUpperCase();
  const invAmt = String(rowField_(row, ["Invoice_Amount"]) || "").trim().toUpperCase();
  if (invId === "UNALLOCATED_ADVANCE" || invNum === "UNALLOCATED_ADVANCE") return true;
  const errTokens = { "#N/A": true, "#VALUE!": true, "#REF!": true, "#NAME?": true };
  const invIdErr = Boolean(errTokens[invId]);
  const invNumErr = Boolean(errTokens[invNum]);
  const hasValidInvId = Boolean(invId) && !invIdErr;
  const hasValidInvNum = Boolean(invNum) && !invNumErr;
  if (!hasValidInvId && !hasValidInvNum) {
    if (invIdErr || invNumErr || errTokens[invAmt]) return true;
  }
  return false;
}

function isExcludedAllocationRow_(row) {
  const st = String(rowField_(row, ["Allocation_Status", "Status"]) || "").trim().toUpperCase();
  if (["CANCELLED", "CANCELED", "REJECTED", "VOID", "REVERSED"].includes(st)) return true;
  return isInvalidLegacyAllocationRow_(row);
}

function residentMatchesFinancialRow_(row, key, propertyId, ownershipSet, ownerSet) {
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const targetPid = norm(propertyId);
  if (!targetPid) return false;
  const rPid = norm(rowField_(row, ["PropertyID", "Property_ID", "Property ID"]));
  if (rPid !== targetPid) return false;
  const rOwn = norm(rowField_(row, ["Ownership_ID", "OwnershipID", "Ownership ID"]));
  const rOwner = norm(rowField_(row, ["OwnerID", "Owner_ID", "Owner ID"]));
  if (rOwn) {
    if (!ownershipSet.has(rOwn)) return false;
    if (ownerSet.size && rOwner && !ownerSet.has(rOwner)) return false;
    return true;
  }
  // Legacy records with blank Ownership_ID are matched ONLY for receipts when PropertyID matches
  // AND OwnerID is non-empty and matches the authenticated Resident's verified OwnerID.
  if (key === "receipts") {
    return ownerSet.size > 0 && rOwner !== "" && ownerSet.has(rOwner);
  }
  return false;
}

function residentScopedBillAllocations_(ss, propertyId, currentIds, allBillRows, currentOwnerIds) {
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const targetPid = norm(propertyId);
  const ownershipSet = new Set((currentIds || []).map(norm).filter(Boolean));
  const ownerSet = new Set((currentOwnerIds || []).map(norm).filter(Boolean));

  const recSheet = ss.getSheetByName("Fund Inflow Register");
  const invSheet = ss.getSheetByName("Invoice_Register") || ss.getSheetByName("Invoice Register");
  const scopedTxnIds = new Set();
  const scopedReceiptNos = new Set();
  if (recSheet) {
    findRowsByHeaderValue_(recSheet, "PropertyID", propertyId).forEach(r => {
      if (!residentMatchesFinancialRow_(r, "receipts", propertyId, ownershipSet, ownerSet)) return;
      const txnId = norm(rowField_(r, ["Transaction_ID", "TransactionID", "Txn_ID"]));
      const recNo = norm(rowField_(r, ["Receipt_Number", "Receipt_No", "ReceiptNo"]));
      if (txnId) scopedTxnIds.add(txnId);
      if (recNo) scopedReceiptNos.add(recNo);
    });
  }

  const scopedInvIds = new Set();
  const scopedInvNums = new Set();
  if (invSheet) {
    findRowsByHeaderValue_(invSheet, "PropertyID", propertyId).forEach(r => {
      if (!residentMatchesFinancialRow_(r, "invoices", propertyId, ownershipSet, ownerSet)) return;
      const invId = norm(rowField_(r, ["InvoiceID", "Invoice_ID"]));
      const invNum = norm(rowField_(r, ["Invoice_Number", "Invoice_No"]));
      if (invId) scopedInvIds.add(invId);
      if (invNum) scopedInvNums.add(invNum);
    });
  }

  return (allBillRows || []).filter(r => {
    if (isExcludedAllocationRow_(r)) return false;
    const rPid = norm(rowField_(r, ["PropertyID", "Property_ID", "Property ID"]));
    const rOwn = norm(rowField_(r, ["Ownership_ID", "OwnershipID", "Ownership ID"]));
    const rOwner = norm(rowField_(r, ["OwnerID", "Owner_ID", "Owner ID"]));
    if (rPid && rPid !== targetPid) return false;
    if (rOwn && !ownershipSet.has(rOwn)) return false;
    if (ownerSet.size && rOwner && !ownerSet.has(rOwner)) return false;
    if (rPid === targetPid && rOwn && ownershipSet.has(rOwn)) return true;
    if (rPid === targetPid && !rOwn && ownerSet.size > 0 && rOwner !== "" && ownerSet.has(rOwner)) return true;
    const rTxn = norm(rowField_(r, ["Transaction_ID", "TransactionID", "Txn_ID"]));
    const rInvId = norm(rowField_(r, ["InvoiceID", "Invoice_ID"]));
    const rInvNum = norm(rowField_(r, ["Invoice_Number", "Invoice_No"]));
    return (
      (rTxn && (scopedTxnIds.has(rTxn) || scopedReceiptNos.has(rTxn))) ||
      (rInvId && scopedInvIds.has(rInvId)) ||
      (rInvNum && scopedInvNums.has(rInvNum))
    );
  });
}

function residentModuleRecords_(session,key,ss,sheet){
  const norm=v=>String(v==null?"":v).trim().toUpperCase();
  const propertyId=String(session.propertyId||"").trim(),ownershipId=String(session.ownershipId||"").trim();
  let currentRows=[];
  if(session&&session.adminResidentPreview){
    if(propertyId&&ownershipId){
      const ownershipSheet=ss&&ss.getSheetByName("Ownership History");
      if(ownershipSheet){
        currentRows=findRowsByHeaderValue_(ownershipSheet,"PropertyID",propertyId).filter(r=>{
          const st=norm(rowField_(r,["Ownership_Status","Ownership Status"]));
          const rOwn=norm(rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"]));
          return (st==="CURRENT"||st==="ACTIVE")&&rOwn===norm(ownershipId);
        });
      }
    }
  }else{
    currentRows=validateResidentOwnershipMapping_(session,ss);
  }
  if(!sheet)return [];
  const currentIds=Array.from(new Set(currentRows.map(r=>String(rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"])||"").trim()).filter(Boolean)));
  const resolvedOwnerIds=Array.from(new Set(currentRows.map(r=>String(rowField_(r,["OwnerID","Owner_ID","Owner ID"])||"").trim()).filter(Boolean)));
  const sessionOwnerId=String(session&&session.ownerId||"").trim();
  const currentOwnerIds=resolvedOwnerIds.length?resolvedOwnerIds:(sessionOwnerId?[sessionOwnerId]:[]);
  const ownershipSetUpper=new Set(currentIds.map(norm).filter(Boolean));
  const ownerSetUpper=new Set(currentOwnerIds.map(norm).filter(Boolean));
  if (key === "billWiseDetails") {
    return currentIds.length ? residentScopedBillAllocations_(ss, propertyId, currentIds, sheetObjects_(sheet), currentOwnerIds) : [];
  }
  if(["properties","propertyUtilityDetails","invoices","receipts","ownershipHistory","tenants","activityRequests"].includes(key)){
    if(!propertyId)return [];
    let rows=findRowsByHeaderValue_(sheet,"PropertyID",propertyId);
    if(key==="ownershipHistory")return rows.filter(r=>{const st=norm(rowField_(r,["Ownership_Status","Ownership Status"]));const rOwn=norm(rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"]));return (st==="CURRENT"||st==="ACTIVE")&&currentIds.some(id=>norm(id)===rOwn);});
    if(key==="tenants")return rows.filter(r=>String(r.Status||"").trim().toLowerCase()==="active");
    if(key==="activityRequests")return rows.filter(r=>{const rOwn=norm(rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"]));const rReq=norm(rowField_(r,["Requested_By","Requested By"]));return (!rOwn||currentIds.some(id=>norm(id)===rOwn))||(!session.adminResidentPreview&&rReq===norm(session.userId));});
    if(["invoices","receipts"].includes(key)){
      if(!currentIds.length)return [];
      const eligible=[];
      let ownershipMatchCount=0;
      let ownerMatchCount=0;
      const rejectedReasons={ownershipMismatch:0,ownerMismatch:0,blankOwnershipUnverifiedOwner:0};
      for(let i=0;i<rows.length;i++){
        const r=rows[i];
        const rOwn=norm(rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"]));
        const rOwner=norm(rowField_(r,["OwnerID","Owner_ID","Owner ID"]));
        if(rOwn&&ownershipSetUpper.has(rOwn))ownershipMatchCount++;
        if(rOwner&&ownerSetUpper.has(rOwner))ownerMatchCount++;
        if(residentMatchesFinancialRow_(r,key,propertyId,ownershipSetUpper,ownerSetUpper)){
          eligible.push(r);
        }else if(key==="receipts"){
          if(!rOwn){
            rejectedReasons.blankOwnershipUnverifiedOwner++;
          }else if(!ownershipSetUpper.has(rOwn)){
            rejectedReasons.ownershipMismatch++;
          }else if(ownerSetUpper.size&&rOwner&&!ownerSetUpper.has(rOwner)){
            rejectedReasons.ownerMismatch++;
          }
        }
      }
      if(key==="receipts"){
        const totalSheetRows=Math.max(0,sheet.getLastRow()-1);
        console.info("ABAS_PAYMENT_HISTORY_DIAG",JSON.stringify({
          endpoint:"residentModuleRecords",
          module:"receipts",
          userId:String(session&&session.userId||""),
          propertyId:propertyId,
          ownershipId:ownershipId,
          verifiedOwnerIdsCount:ownerSetUpper.size,
          totalSheetRows:totalSheetRows,
          propertyMatchCount:rows.length,
          ownershipMatchCount:ownershipMatchCount,
          ownerMatchCount:ownerMatchCount,
          eligibleCount:eligible.length,
          rejectedCount:Math.max(0,totalSheetRows-eligible.length),
          rejectedReasons:{
            propertyMismatch:Math.max(0,totalSheetRows-rows.length),
            ownershipMismatch:rejectedReasons.ownershipMismatch,
            ownerMismatch:rejectedReasons.ownerMismatch,
            blankOwnershipUnverifiedOwner:rejectedReasons.blankOwnershipUnverifiedOwner
          }
        }));
      }
      return eligible;
    }
    return rows;
  }
  if(key==="owners")return currentOwnerIds.flatMap(id=>findRowsByHeaderValue_(sheet,"OwnerID",id));
  if(key==="financialYears")return sheetObjects_(sheet);
  if(key==="notices")return scopeRecords_(session,key,sheetObjects_(sheet),ss);
  if(key==="gallery")return scopeRecords_(session,key,sheetObjects_(sheet),ss);
  if(key==="galleryPhotos"){
    const gallerySheet=ss.getSheetByName("Gallery Master");
    if(!gallerySheet)return [];
    const visibleGalleryIds=new Set(
      scopeRecords_(session,"gallery",sheetObjects_(gallerySheet),ss)
        .filter(r=>!["inactive","archived","deleted"].includes(String(r.Status||"").trim().toLowerCase()))
        .map(r=>norm(r.Gallery_ID))
        .filter(Boolean)
    );
    return sheetObjects_(sheet).filter(r=>visibleGalleryIds.has(norm(r.Gallery_ID))&&!["inactive","archived","deleted"].includes(String(r.Status||"").trim().toLowerCase()));
  }
  return [];
}
function scopeRecords_(session,key,records,ss) {
  if (session.role !== "Resident") return records;
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const propertyId = String(session.propertyId || "").trim();
  let currentOwnerships = [];
  if (session && session.adminResidentPreview) {
    if (propertyId && session.ownershipId) {
      const ownershipSheet = ss && ss.getSheetByName("Ownership History");
      if (ownershipSheet) {
        currentOwnerships = findRowsByHeaderValue_(ownershipSheet, "PropertyID", propertyId).filter(r => {
          const st = norm(rowField_(r, ["Ownership_Status", "Ownership Status"]));
          const rOwn = norm(rowField_(r, ["Ownership_ID", "OwnershipID", "Ownership ID"]));
          return (st === "CURRENT" || st === "ACTIVE") && rOwn === norm(session.ownershipId);
        });
      }
    }
  } else {
    currentOwnerships = validateResidentOwnershipMapping_(session, ss);
  }
  const currentOwnershipIds = currentOwnerships.map(r=>norm(rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"]))).filter(Boolean);
  const currentOwnerIds = currentOwnerships.map(r=>norm(rowField_(r,["OwnerID","Owner_ID","Owner ID"]))).filter(Boolean);
  const ownershipSetUpper = new Set(currentOwnershipIds);
  const ownerSetUpper = new Set(currentOwnerIds);
  if (["properties","propertyUtilityDetails"].includes(key)) return records.filter(r=>norm(rowField_(r,["PropertyID","Property_ID","Property ID"]))===norm(propertyId));
  if (key === "billWiseDetails") return residentScopedBillAllocations_(ss, propertyId, currentOwnershipIds, records, currentOwnerIds);
  if (["invoices","receipts"].includes(key)) return currentOwnershipIds.length ? records.filter(r=>residentMatchesFinancialRow_(r,key,propertyId,ownershipSetUpper,ownerSetUpper)) : [];
  if (key === "ownershipHistory") return records.filter(r=>norm(rowField_(r,["PropertyID","Property_ID","Property ID"]))===norm(propertyId)&&["CURRENT","ACTIVE"].includes(norm(rowField_(r,["Ownership_Status","Ownership Status"]))));
  if (key === "owners") {
    const ids = currentOwnerships.map(r=>norm(rowField_(r,["OwnerID","Owner_ID","Owner ID"])));
    return records.filter(r=>ids.includes(norm(rowField_(r,["OwnerID","Owner_ID","Owner ID"]))));
  }
  if (key === "tenants") return records.filter(r=>norm(rowField_(r,["PropertyID","Property_ID","Property ID"]))===norm(propertyId)&&String(r.Status||"").trim().toLowerCase()==="active");
  if (key === "activityRequests") return records.filter(r=>norm(rowField_(r,["PropertyID","Property_ID","Property ID"]))===norm(propertyId)&&((!rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"])||currentOwnershipIds.includes(norm(rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"]))))||norm(r.Requested_By)===norm(session.userId)));
  const hasActiveTenant=()=>sheetObjects_(ss.getSheetByName("Tenant Master")).some(t=>norm(rowField_(t,["PropertyID","Property_ID","Property ID"]))===norm(propertyId)&&String(t.Status||"").trim().toLowerCase()==="active");
  const todayKey = fundDateKey_(new Date());
  if (key === "notices") return records.filter(r=>{
    const status=String(r.Notice_Status||r.Status||"").trim().toLowerCase();
    if (status && !["published","active"].includes(status)) return false;
    const pubKey=fundDateKey_(r.Publish_Date),expKey=fundDateKey_(r.Expiry_Date);
    if (pubKey && pubKey > todayKey) return false;
    if (expKey && expKey < todayKey) return false;
    const visibility=String(r.Visibility||"").trim().toLowerCase();
    if (!visibility||["all","public","all residents","residents only","residents","all owners","all members"].includes(visibility)) return true;
    if (visibility==="owners only"||visibility==="owner only") return currentOwnerships.length>0;
    if (visibility==="tenants only"||visibility==="tenant only") return hasActiveTenant();
    if (visibility==="selected properties"||visibility==="selected flats") return String(r.Selected_Properties||r["Selected Properties"]||r.Target_Properties||r.PropertyIDs||r.PropertyID||"").split(/[,;|]+/).map(x=>norm(x)).filter(Boolean).includes(norm(propertyId));
    return false;
  });
  if (key === "gallery") return records.filter(r=>{
    const visibility=String(r.Visibility||"").trim().toLowerCase();
    if (["committee","committee only","admin","admin only","staff","staff only"].includes(visibility)) return false;
    if (!visibility||["all","public","residents only","all residents","residents","all members"].includes(visibility)) return true;
    if (visibility==="owners only"||visibility==="owner only") return currentOwnerships.length>0;
    if (visibility==="tenants only"||visibility==="tenant only") return hasActiveTenant();
    return false;
  });
  return [];
}
function extractSocietyRegistrationNo_(society) {
  if (!society) return "";
  return String(
    society.Society_Registration_No ||
    society.Registration_No ||
    society.Registered_No ||
    society.Reg_No ||
    society.Society_Reg_No ||
    society.Registration_Number ||
    society["Registration No"] ||
    society["Society Registration No"] ||
    ""
  ).trim();
}
function societyPublic_(session) {
  return {
    societyCode: session.societyCode,
    societyName: session.societyName || "",
    societyAddress: session.societyAddress || "",
    societyRegistrationNo: session.societyRegistrationNo || "",
    societyPhone: session.societyPhone || "",
    societyEmail: session.societyEmail || "",
    societyLogo: session.societyLogo || ""
  };
}
function liveSocietyPublic_(session) {
  const code = normalizeSociety_(session && session.societyCode);
  if (!code) return societyPublic_(session || {});
  const cache = CacheService.getScriptCache();
  const metaKey = "SOC_META_" + sha256_(code);
  const cached = cache.get(metaKey);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) { cache.remove(metaKey); }
  }
  try {
    const master = openSsCached_(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
    const societySheet = master.getSheetByName("Society Master");
    const rows = societySheet ? findRowsByHeaderValue_(societySheet, "Society_Code", code) : [];
    const society = rows[0];
    if (society) {
      const meta = {
        societyCode: code,
        societyName: String(society.Society_Name || session.societyName || "").trim(),
        societyAddress: String(society.Society_Address || society.Registered_Address || society.Address || session.societyAddress || "").trim(),
        societyRegistrationNo: extractSocietyRegistrationNo_(society) || String(session.societyRegistrationNo || ""),
        societyPhone: String(rowField_(society, ["Society_Phone", "Contact_Phone", "Phone", "Mobile_No", "Contact_No"]) || session.societyPhone || "").trim(),
        societyEmail: String(rowField_(society, ["Society_Email", "Email", "Email_ID", "Contact_Email"]) || session.societyEmail || "").trim(),
        societyLogo: String(rowField_(society, ["Society_Logo", "Logo_URL", "Logo"]) || session.societyLogo || "").trim()
      };
      cache.put(metaKey, JSON.stringify(meta), 300);
      return meta;
    }
  } catch (e) {}
  return societyPublic_(session || {});
}
function updateSocietySettings_(session, body) {
  requireRole_(session, ["Admin"]);
  const code = normalizeSociety_(session.societyCode);
  const societyName = cleanText_(body.societyName, 200);
  const societyAddress = cleanText_(body.societyAddress, 400);
  const societyRegistrationNo = cleanText_(body.societyRegistrationNo, 120);
  const societyPhone = cleanText_(body.societyPhone, 40);
  const societyEmail = cleanText_(body.societyEmail, 120);
  if (!societyName) throw new Error("Society Name is required.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const master = SpreadsheetApp.openById(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
    const societySheet = master.getSheetByName("Society Master");
    if (!societySheet) throw new Error("Missing Central Master tab: Society Master");
    ensureHeaders_(societySheet, ["Society_Name", "Society_Address", "Society_Registration_No"]);
    const rows = findRowsByHeaderValue_(societySheet, "Society_Code", code);
    if (rows.length !== 1) throw new Error("Society record not found.");
    const current = rows[0];
    const patch = {
      Society_Name: societyName,
      Society_Address: societyAddress,
      Society_Registration_No: societyRegistrationNo
    };
    const headers = headerMap_(societySheet);
    if (headers.indexOf("Registered_Address") >= 0) patch.Registered_Address = societyAddress;
    if (headers.indexOf("Registration_No") >= 0) patch.Registration_No = societyRegistrationNo;
    if (body.societyPhone !== undefined) {
      if (headers.indexOf("Society_Phone") >= 0) patch.Society_Phone = societyPhone;
      else if (headers.indexOf("Contact_Phone") >= 0) patch.Contact_Phone = societyPhone;
      else if (headers.indexOf("Phone") >= 0) patch.Phone = societyPhone;
    }
    if (body.societyEmail !== undefined) {
      if (headers.indexOf("Society_Email") >= 0) patch.Society_Email = societyEmail;
      else if (headers.indexOf("Contact_Email") >= 0) patch.Contact_Email = societyEmail;
      else if (headers.indexOf("Email_ID") >= 0) patch.Email_ID = societyEmail;
    }
    updateByHeaders_(societySheet, current.__row, patch, ["Society_Code", "Database_ID", "Society_Status"]);
    const cache = CacheService.getScriptCache();
    cache.remove("AUTH_HEADERS_" + sha256_(String(societySheet.getParent().getId()) + "|" + societySheet.getName()));
    cache.remove("SOC_META_" + sha256_(code));
    const resolvedPhone = body.societyPhone !== undefined ? societyPhone : String(rowField_(current, ["Society_Phone", "Contact_Phone", "Phone", "Mobile_No", "Contact_No"]) || "").trim();
    const resolvedEmail = body.societyEmail !== undefined ? societyEmail : String(rowField_(current, ["Society_Email", "Email", "Email_ID", "Contact_Email"]) || "").trim();
    const resolvedLogo = String(rowField_(current, ["Society_Logo", "Logo_URL", "Logo"]) || "").trim();
    const updatedMeta = { societyCode: code, societyName, societyAddress, societyRegistrationNo, societyPhone: resolvedPhone, societyEmail: resolvedEmail, societyLogo: resolvedLogo };
    cache.put("SOC_META_" + sha256_(code), JSON.stringify(updatedMeta), 60);
    session.societyName = societyName;
    session.societyAddress = societyAddress;
    session.societyRegistrationNo = societyRegistrationNo;
    session.societyPhone = resolvedPhone;
    session.societyEmail = resolvedEmail;
    session.societyLogo = resolvedLogo;
    if (body && body.token) {
      cache.put("SESSION_" + body.token, JSON.stringify(session), CONFIG.SESSION_TTL_SECONDS);
    }
    bumpDashboardCacheVersion_(code);
    auditEvent_(session, "UPDATE", "Society Master", code, "Society profile updated", {
      Society_Name: current.Society_Name || "",
      Society_Address: current.Society_Address || current.Registered_Address || "",
      Society_Registration_No: extractSocietyRegistrationNo_(current)
    }, updatedMeta);
    return json_({ status: "success", society: updatedMeta });
  } finally {
    lock.releaseLock();
  }
}

function logAuthDiagnostic_(eventName, details) {
  try {
    const src = details || {};
    const safe = {
      event: String(eventName || "AUTH_EVENT"),
      societyCode: String(src.societyCode || ""),
      userId: String(src.userId || ""),
      role: String(src.role || ""),
      status: String(src.status || ""),
      outcome: String(src.outcome || ""),
      reason: String(src.reason || "").slice(0, 160)
    };
    if (src.lookupMs !== undefined) safe.lookupMs = Number(src.lookupMs || 0);
    if (src.passwordVerifyMs !== undefined) safe.passwordVerifyMs = Number(src.passwordVerifyMs || 0);
    if (src.authMs !== undefined) safe.authMs = Number(src.authMs || 0);
    console.info("ABAS_AUTH_DIAG", JSON.stringify(safe));
  } catch (e) {}
}

function checkAccessWindow_(userRecord) {
  if (!userRecord) return;
  const todayKey = fundDateKey_(new Date());
  if (!todayKey) return;
  const startRaw = rowField_(userRecord, ["Access_Start_Date", "Access Start Date"]);
  const endRaw = rowField_(userRecord, ["Access_End_Date", "Access End Date"]);
  const startKey = startRaw ? fundDateKey_(startRaw) : "";
  const endKey = endRaw ? fundDateKey_(endRaw) : "";
  if (startKey && todayKey < startKey) {
    throw new Error("Account access is not active yet.");
  }
  if (endKey && todayKey > endKey) {
    throw new Error("Account access has expired.");
  }
}

function login_(body) {
  const authStartedAt = Date.now();
  let lookupMs = 0, passwordVerifyMs = 0;
  const code = normalizeSociety_(body.societyCode);
  const loginId = normalizeLogin_(body.loginId);
  const password = String(body.password || "");
  if (!code || !loginId || !password) {
    throw new Error("Society Code, Login ID and Password are required.");
  }

  const cache = CacheService.getScriptCache();
  const failKey = "LOGIN_FAIL_" + sha256_(code + "|" + loginId);
  if (Number(cache.get(failKey) || 0) >= 10) {
    const err = new Error("Too many sign-in attempts. Please wait 15 minutes.");
    err.code = "RATE_LIMITED";
    logAuthDiagnostic_("LOGIN_RATE_LIMITED", { societyCode: code, outcome: "BLOCKED", reason: "Rate limit exceeded" });
    throw err;
  }

  let context;
  const genericFailure = "Unable to sign in. Check your Society Code, Login ID and Password, or contact your society administrator.";
  try {
    const lookupStartedAt = Date.now();
    context = loginContext_(code, loginId);
    lookupMs = Date.now() - lookupStartedAt;
  } catch (lookupError) {
    const lookupMessage = String(lookupError && lookupError.message || "").toLowerCase();
    if (lookupMessage.includes("society not found") ||
        lookupMessage.includes("database is not configured") ||
        lookupMessage.includes("missing central master") ||
        lookupMessage.includes("missing central user access")) {
      recordLoginFailure_(failKey, cache);
      logAuthDiagnostic_("LOGIN_LOOKUP_FAILED", { societyCode: code, outcome: "DENIED", reason: "Society lookup failed" });
      throw new Error(genericFailure);
    }
    logAuthDiagnostic_("LOGIN_SERVICE_ERROR", { societyCode: code, outcome: "ERROR", reason: "Lookup service unavailable" });
    throw new Error("Authentication service temporarily unavailable. Please try again later.");
  }

  const society = context.society;
  const usersSheet = context.usersSheet;
  const user = context.user;
  const expected = String(rowField_(user, ["Password_Hash", "Password Hash"]) || "").trim();
  const rawSalt = rowField_(user, ["Password_Salt", "Password Salt"]);
  const currentSalt = String(rawSalt == null ? "" : rawSalt);

  // Keep the same response for unknown Login ID or missing password metadata.
  if (!user || !currentSalt || !expected) {
    recordLoginFailure_(failKey, cache);
    logAuthDiagnostic_("LOGIN_USER_MISSING_OR_NO_CREDS", { societyCode: code, outcome: "DENIED", reason: "Invalid credentials" });
    throw new Error(genericFailure);
  }

  // Check the existing v5.1 SHA-256 format first; upgrade it after successful sign-in.
  const passwordStartedAt = Date.now();
  const legacyMatch = expected.length === 64 &&
    constantTimeEqual_(sha256_(currentSalt + password), expected);
  const currentMatch = !legacyMatch &&
    constantTimeEqual_(hashPassword_(currentSalt, password), expected);
  passwordVerifyMs = Date.now() - passwordStartedAt;

  if (!legacyMatch && !currentMatch) {
    recordLoginFailure_(failKey, cache);
    logAuthDiagnostic_("LOGIN_PASSWORD_MISMATCH", { societyCode: code, outcome: "DENIED", reason: "Invalid credentials" });
    throw new Error(genericFailure);
  }

  const mergedUser = enrichUserWithSocietyMaster_(society && society.Database_ID, user);
  const accountStatusRaw = String(rowField_(mergedUser, ["Account_Status", "Account Status"]) || "").trim();
  const accountStatusLower = accountStatusRaw.toLowerCase();
  if (accountStatusLower !== "active") {
    recordLoginFailure_(failKey, cache);
    logAuthDiagnostic_("LOGIN_INACTIVE_ACCOUNT", {
      societyCode: code,
      userId: String(rowField_(mergedUser, ["UserID", "User_ID", "Access_ID"]) || "").trim(),
      status: accountStatusRaw || "Blank",
      outcome: "DENIED",
      reason: "Account status not active"
    });
    if (accountStatusLower === "inactive") {
      throw new Error("Your account is inactive.");
    }
    throw new Error(genericFailure);
  }

  try {
    checkAccessWindow_(mergedUser);
  } catch (windowErr) {
    logAuthDiagnostic_("LOGIN_ACCESS_WINDOW_DENIED", {
      societyCode: code,
      userId: String(rowField_(mergedUser, ["UserID", "User_ID", "Access_ID"]) || "").trim(),
      status: accountStatusRaw,
      outcome: "DENIED",
      reason: String(windowErr && windowErr.message || windowErr)
    });
    throw windowErr;
  }

  cache.remove(failKey);
  if (legacyMatch) {
    // Only resolve header columns when upgrading a legacy v5.1 SHA-256 hash.
    const loginHeaders = cachedAuthHeaders_(usersSheet);
    const saltCol = headerColumnIndex_(loginHeaders, "Password_Salt") + 1;
    const hashCol = headerColumnIndex_(loginHeaders, "Password_Hash") + 1;
    if (!saltCol || !hashCol) throw new Error("Authentication columns are missing from Society User Access.");
    const salt = randomHex_(24);
    usersSheet.getRange(user.__row, saltCol).setValue(salt);
    usersSheet.getRange(user.__row, hashCol).setValue(hashPassword_(salt, password));
  }
  // Last_Login is deferred to an authenticated metadata request after Dashboard mount.

  const normalizedRole = normalizeRole_(rowField_(mergedUser, ["Role", "User_Role", "User Role"]));
  if (!normalizedRole) {
    logAuthDiagnostic_("LOGIN_UNAUTHORIZED_ROLE", {
      societyCode: code,
      userId: String(rowField_(mergedUser, ["UserID", "User_ID", "Access_ID"]) || "").trim(),
      outcome: "DENIED",
      reason: "Unauthorized role"
    });
    throw new Error("Your account role is not authorized. Contact your society Admin.");
  }

  let resolvedUserId = String(rowField_(mergedUser, ["UserID", "User_ID", "Access_ID"]) || "").trim();
  if (!resolvedUserId) {
    const loginHeaders = cachedAuthHeaders_(usersSheet);
    const userIdCol = headerColumnIndex_(loginHeaders, "UserID") + 1;
    resolvedUserId = "USR-" + randomHex_(6).toUpperCase();
    if (userIdCol && user.__row) {
      usersSheet.getRange(user.__row, userIdCol).setValue(resolvedUserId);
    }
    mergedUser.UserID = resolvedUserId;
  }

  let finalPropertyId = String(rowField_(mergedUser, ["PropertyID", "Property_ID", "Property ID"]) || "").trim();
  let finalOwnershipId = String(rowField_(mergedUser, ["Ownership_ID", "OwnershipID", "Ownership ID"]) || "").trim();
  let finalOwnerId = String(rowField_(mergedUser, ["OwnerID", "Owner_ID", "Owner ID"]) || "").trim();
  const hasMappingConflict = Boolean(mergedUser.__mappingConflict);

  if (hasMappingConflict) {
    const conflictDetails = mergedUser.__mappingConflictDetails || {};
    if (normalizedRole === "Resident") {
      logMappingAudit_("LOGIN_BLOCKED_MAPPING_CONFLICT", {
        userId: resolvedUserId,
        societyCode: code,
        role: normalizedRole,
        conflict: conflictDetails
      });
      throw new Error("User mapping conflict detected between Central and Society records. Contact your Society Admin to verify your flat assignment.");
    }
    // Non-Resident accounts (Committee, Accountant, Admin) are not blocked by flat mapping discrepancies,
    // but conflicting fields must never be silently assigned in the active session.
    logMappingAudit_("LOGIN_MAPPING_CONFLICT_NON_RESIDENT_ALLOWED", {
      userId: resolvedUserId,
      societyCode: code,
      role: normalizedRole,
      conflict: conflictDetails
    });
    if (conflictDetails.PropertyID) {
      finalPropertyId = "";
      finalOwnershipId = "";
      finalOwnerId = "";
    } else {
      if (conflictDetails.Ownership_ID) finalOwnershipId = "";
      if (conflictDetails.OwnerID) finalOwnerId = "";
    }
  }

  if (normalizedRole === "Resident" && (finalPropertyId || finalOwnershipId) && society && society.Database_ID) {
    try {
      const ss = SpreadsheetApp.openById(String(society.Database_ID));
      const verifiedMapping = validatePropertyOwnershipRelation_(ss, finalPropertyId, finalOwnershipId, finalOwnerId, {
        allowPartialMissing: !finalOwnershipId
      });
      if (verifiedMapping) {
        if (verifiedMapping.propertyId) finalPropertyId = verifiedMapping.propertyId;
        if (verifiedMapping.ownershipId && (verifiedMapping.ownershipId !== finalOwnershipId || !finalOwnershipId)) {
          finalOwnershipId = verifiedMapping.ownershipId;
          mergedUser.Ownership_ID = finalOwnershipId;
        }
        if (verifiedMapping.ownerId && (!finalOwnerId || finalOwnershipId === verifiedMapping.ownershipId)) {
          finalOwnerId = verifiedMapping.ownerId;
          mergedUser.OwnerID = finalOwnerId;
        }
      }
    } catch (mappingErr) {
      logMappingAudit_("LOGIN_MAPPING_VALIDATION_FAILED", {
        userId: resolvedUserId,
        societyCode: code,
        role: normalizedRole,
        propertyId: finalPropertyId,
        ownershipId: finalOwnershipId,
        ownerId: finalOwnerId,
        reason: String(mappingErr && mappingErr.message || mappingErr)
      });
      throw mappingErr;
    }
  }

  logMappingAudit_("LOGIN_PRESERVED_MAPPING", {
    userId: resolvedUserId,
    societyCode: code,
    role: normalizedRole,
    propertyId: finalPropertyId,
    ownershipId: finalOwnershipId,
    ownerId: finalOwnerId
  });

  // Every successful device login receives a separate, unpredictable token.
  // No existing device session is invalidated by a new login.
  const token = randomHex_(32);
  const rawLoginId = rowField_(mergedUser, ["Login_ID", "Login ID"]);
  const session = {
    societyCode: code,
    societyName: String(society.Society_Name || ""),
    societyAddress: String(society.Society_Address || society.Registered_Address || society.Address || ""),
    societyRegistrationNo: extractSocietyRegistrationNo_(society),
    databaseId: String(society.Database_ID),
    fullName: String(mergedUser.Full_Name || ""),
    userId: resolvedUserId,
    loginId: String(rawLoginId == null ? "" : rawLoginId).trim(),
    role: normalizedRole,
    propertyId: finalPropertyId,
    ownershipId: finalOwnershipId,
    ownerId: finalOwnerId,
    mappingConflict: hasMappingConflict,
    email: String(mergedUser.Email_ID || "").trim(),
    mobile: String(mergedUser.Mobile_No || "").trim(),
    userAccessRow: Number(user.__row || 0)
  };
  cache.put("SESSION_" + token, JSON.stringify(session), CONFIG.SESSION_TTL_SECONDS);
  // The login response already contains this validated profile. Cache the safe
  // server-side profile so the first protected Dashboard request does not repeat
  // a Central Master user-list read. Role/status changes invalidate this cache.
  const safeAuthUser = Object.assign(publicUser_(mergedUser), {
    PropertyID: finalPropertyId,
    Ownership_ID: session.ownershipId,
    OwnerID: session.ownerId,
    Mapping_Conflict: hasMappingConflict
  });
  cache.put(sessionUserCacheKey_(code, session.userId), JSON.stringify(safeAuthUser), 30);

  const clientUser = Object.assign({}, session, { accountStatus: accountStatusRaw || "Active" });
  delete clientUser.databaseId;
  delete clientUser.userAccessRow;
  const authElapsedMs = Date.now() - authStartedAt;
  logAuthDiagnostic_("LOGIN_SUCCESS", {
    societyCode: code,
    userId: resolvedUserId,
    role: normalizedRole,
    status: accountStatusRaw || "Active",
    outcome: "SUCCESS",
    lookupMs: lookupMs,
    passwordVerifyMs: passwordVerifyMs,
    authMs: authElapsedMs
  });
  return json_({
    status: "success",
    token: token,
    expiresIn: CONFIG.SESSION_TTL_SECONDS,
    user: clientUser,
    performance: { lookupMs: lookupMs, passwordVerifyMs: passwordVerifyMs, authMs: authElapsedMs }
  });
}

function updateLoginActivity_(token) {
  if (!token) throw new Error("Authentication required.");
  const cache=CacheService.getScriptCache(), raw=cache.get("SESSION_"+token);
  if (!raw) throw new Error("Session expired. Sign in again.");
  const session=JSON.parse(raw), row=Number(session.userAccessRow||0);
  if (!row || !session.societyCode || !session.userId) return json_({status:"success",skipped:true});
  const master=SpreadsheetApp.openById(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
  const sh=master.getSheetByName("Society User Access");
  if (!sh) throw new Error("Missing Central Master tab: Society User Access");
  const headers=cachedAuthHeaders_(sh),
    userIdCol=headerColumnIndex_(headers,"UserID")+1,
    societyCol=headerColumnIndex_(headers,"Society_Code")+1,
    statusCol=headerColumnIndex_(headers,"Account_Status")+1,
    lastLoginCol=headerColumnIndex_(headers,"Last_Login")+1;
  if (!userIdCol||!societyCol||!statusCol||!lastLoginCol) throw new Error("Login activity columns are missing.");
  // Confirm the cached row still belongs to this user/society and is active.
  const values=sh.getRange(row,1,1,headers.length).getValues()[0], user=objectFromRow_(headers,values);
  const rowUid = String(rowField_(user, ["UserID", "User_ID", "Access_ID"]) || "").trim().toUpperCase();
  const rowSoc = normalizeSociety_(rowField_(user, ["Society_Code", "Society Code"]));
  const rowStatus = String(rowField_(user, ["Account_Status", "Account Status"]) || "").trim().toLowerCase();
  if (rowUid !== String(session.userId || "").trim().toUpperCase() ||
      rowSoc !== normalizeSociety_(session.societyCode) ||
      rowStatus !== "active") return json_({status:"success",skipped:true});
  const now=new Date();
  sh.getRange(row,lastLoginCol).setValue(now);
  // Update ONLY Last_Login in User Master & Role Management; never overwrite mapping fields during login activity.
  const updatedMaster = updateSocietyUserMasterLastLogin_(session.databaseId, session.userId, now);
  if (!updatedMaster) {
    const preserved = enrichUserWithSocietyMaster_(session.databaseId, user);
    syncSocietyUserMasterRow_(session.databaseId, Object.assign({}, preserved, { UserID: session.userId, Last_Login: now }));
  }
  logMappingAudit_("UPDATE_LOGIN_ACTIVITY_SAFE", {
    userId: session.userId,
    societyCode: session.societyCode,
    role: session.role,
    updatedMasterLastLoginOnly: updatedMaster
  });
  return json_({status:"success"});
}

function resolveResidentOwnership_(society, propertyId, providedOwnershipId, providedOwnerId) {
  const pid = cleanText_(propertyId, 80);
  let ownershipId = cleanText_(providedOwnershipId, 80);
  let ownerId = cleanText_(providedOwnerId, 80);
  if (!pid || !society || !society.Database_ID) return { ownershipId, ownerId };
  if (ownershipId && ownerId) return { ownershipId, ownerId };
  const ss = SpreadsheetApp.openById(String(society.Database_ID));
  const ownSh = ss.getSheetByName("Ownership History");
  if (!ownSh) return { ownershipId, ownerId };
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const current = findRowsByHeaderValue_(ownSh, "PropertyID", pid)
    .filter(r => {
      const st = norm(rowField_(r, ["Ownership_Status", "Ownership Status"]));
      return st === "CURRENT" || st === "ACTIVE";
    });
  let matched = null;
  if (ownershipId) {
    matched = current.find(r => norm(rowField_(r, ["Ownership_ID", "OwnershipID", "Ownership ID"])) === norm(ownershipId));
  } else if (ownerId) {
    const ownerMatches = current.filter(r => norm(rowField_(r, ["OwnerID", "Owner_ID", "Owner ID"])) === norm(ownerId));
    if (ownerMatches.length > 1) {
      throw new Error("Multiple current ownership records exist for this property and owner. Please select an explicit Ownership_ID.");
    }
    matched = ownerMatches[0] || null;
  } else if (current.length === 1) {
    matched = current[0];
  } else if (current.length > 1) {
    throw new Error("Multiple current ownership records exist for this property. Please select an explicit Ownership_ID.");
  }
  if (matched) {
    if (!ownershipId) ownershipId = String(rowField_(matched, ["Ownership_ID", "OwnershipID", "Ownership ID"]) || "").trim();
    if (!ownerId) ownerId = String(rowField_(matched, ["OwnerID", "Owner_ID", "Owner ID"]) || "").trim();
  }
  return { ownershipId, ownerId };
}

function adminCreateUser_(session,body) {
  requireRole_(session,["Admin"]);
  const code = normalizeSociety_(body.societyCode || session.societyCode);
  if (code !== session.societyCode) throw new Error("You can only manage users in your own society.");
  const name = cleanText_(body.fullName,100), loginId = normalizeLogin_(body.loginId);
  const email = cleanEmail_(body.email), mobile = cleanText_(body.mobile,20);
  const role = normalizeRole_(body.role);
  const password = String(body.password || "");
  if (!name || !loginId || !email || !mobile) throw new Error("Name, Login ID, email and mobile are required.");
  if (!["Committee","Accountant","Resident"].includes(role)) throw new Error("Admin can create Committee, Accountant or Resident accounts only.");
  validatePassword_(password);
  const propertyId = role === "Resident" ? cleanText_(body.propertyId,80) : cleanText_(body.propertyId,80);
  if (role === "Resident" && !propertyId) throw new Error("Select a Property ID for Resident.");
  const activateImmediately = body.activateImmediately === true;
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const {society,usersSheet,rows} = societyAndUsers_(code);
    if (rows.some(r => normalizeLogin_(r.Login_ID) === loginId)) throw new Error("This Login ID already exists.");
    if (rows.some(r => normalizeEmail_(r.Email_ID) === email)) throw new Error("This email is already registered.");
    ensureHeaders_(usersSheet,USER_HEADERS);
    let resolvedOwn = { ownershipId: cleanText_(body.ownershipId,80), ownerId: cleanText_(body.ownerId,80) };
    if (propertyId) {
      if (role === "Resident" && society && society.Database_ID) {
        const societySs = SpreadsheetApp.openById(String(society.Database_ID));
        const verified = validatePropertyOwnershipRelation_(societySs, propertyId, body.ownershipId, body.ownerId, {
          requireExplicitIfMultiple: true
        });
        resolvedOwn = { ownershipId: verified.ownershipId || "", ownerId: verified.ownerId || "" };
      } else {
        resolvedOwn = resolveResidentOwnership_(society, propertyId, body.ownershipId, body.ownerId);
      }
    }
    const salt = randomHex_(24), now = new Date(), userId = "USR-" + randomHex_(6).toUpperCase();
    const accountStatus = activateImmediately ? "Active" : "Pending";
    const record = {
      Society_Code:code, Login_ID:loginId, UserID:userId, Full_Name:name, Email_ID:email,
      Mobile_No:mobile, Role:role, PropertyID:propertyId, Ownership_ID:resolvedOwn.ownershipId, OwnerID:resolvedOwn.ownerId,
      Account_Status:accountStatus, Password_Salt:salt, Password_Hash:hashPassword_(salt,password),
      Profile_Address:"", Emergency_Contact:"", KYC_Status:"Not Submitted", KYC_Documents:"[]",
      Created_At:now, Created_By:session.userId, Approved_At:activateImmediately?now:"", Approved_By:activateImmediately?session.userId:"", Last_Login:"",
      Password_Changed_At:now
    };
    appendObject_(usersSheet,record);
    syncSocietyUserMasterRow_(society && society.Database_ID, record);
    audit_(session,"USER_CREATED",userId,"New "+role+" user created ("+accountStatus+")");
    return json_({
      status:"success",
      message:activateImmediately
        ? "User created and activated. They can sign in immediately."
        : "User created as Pending. Approve the account before first login.",
      user:{UserID:userId,Login_ID:loginId,Full_Name:name,Role:role,PropertyID:propertyId,Ownership_ID:resolvedOwn.ownershipId,Account_Status:accountStatus}
    });
  } finally { lock.releaseLock(); }
}

function adminListUsers_(session) {
  requireRole_(session,["Admin"]);
  const data = societyAndUsers_(session.societyCode).rows.map(publicUser_);
  return json_({status:"success",users:data});
}
function adminUpdateUser_(session,body){
  requireRole_(session,["Admin"]);const userId=cleanText_(body.userId,100),updates=body.updates||{};
  const context=societyAndUsers_(session.societyCode),user=context.rows.find(x=>String(x.UserID||x.Access_ID)===userId);
  if(!user)throw new Error("User account not found.");
  if(userId===session.userId&&updates.Role&&normalizeRole_(updates.Role)!=="Admin")throw new Error("You cannot change your own Admin role.");
  const patch={};
  if(updates.Full_Name!==undefined){const v=cleanText_(updates.Full_Name,120);if(!v)throw new Error("Full name is required.");patch.Full_Name=v;}
  if(updates.Email_ID!==undefined)patch.Email_ID=cleanEmail_(updates.Email_ID);
  if(updates.Mobile_No!==undefined){const v=cleanText_(updates.Mobile_No,20);if(!/^[+0-9() -]{7,20}$/.test(v))throw new Error("Enter a valid mobile number.");patch.Mobile_No=v;}
  if(updates.Role!==undefined){const role=normalizeRole_(updates.Role);if(!["Committee","Accountant","Resident"].includes(role))throw new Error("Only Committee, Accountant or Resident role can be assigned here.");patch.Role=role;}
  const nextRole=patch.Role||normalizeRole_(user.Role)||String(user.Role||"");
  const allowExplicitClear = updates.clearMappingConfirm === true || updates.allowExplicitMappingClear === true;
  if (allowExplicitClear && nextRole === "Resident") {
    throw new Error("Resident accounts require a valid PropertyID and Ownership_ID mapping.");
  }

  const existingProp = String(rowField_(user, ["PropertyID", "Property_ID", "Property ID"]) || "").trim();
  const existingOwn = String(rowField_(user, ["Ownership_ID", "OwnershipID", "Ownership ID"]) || "").trim();
  const existingOwner = String(rowField_(user, ["OwnerID", "Owner_ID", "Owner ID"]) || "").trim();
  const societySs = context.society && context.society.Database_ID
    ? SpreadsheetApp.openById(String(context.society.Database_ID))
    : SpreadsheetApp.openById(session.databaseId);

  if (updates.PropertyID !== undefined) {
    const incomingProp = cleanText_(updates.PropertyID, 80);
    if (incomingProp) {
      patch.PropertyID = incomingProp;
    } else if (existingProp && allowExplicitClear) {
      patch.PropertyID = "";
    } else if (nextRole === "Resident" && !existingProp) {
      throw new Error("Select an active property for this Resident.");
    }
  }
  if (updates.Ownership_ID !== undefined) {
    const incomingOwn = cleanText_(updates.Ownership_ID, 80);
    if (incomingOwn) {
      patch.Ownership_ID = incomingOwn;
    } else if (existingOwn && allowExplicitClear) {
      patch.Ownership_ID = "";
    }
  }
  if (updates.OwnerID !== undefined) {
    const incomingOwner = cleanText_(updates.OwnerID, 80);
    if (incomingOwner) {
      patch.OwnerID = incomingOwner;
    } else if (existingOwner && allowExplicitClear) {
      patch.OwnerID = "";
    }
  }

  const finalPropertyId = patch.PropertyID !== undefined ? patch.PropertyID : existingProp;
  const propertyChanged = Boolean(patch.PropertyID && patch.PropertyID.toUpperCase() !== existingProp.toUpperCase());
  let finalOwnershipId = patch.Ownership_ID !== undefined
    ? patch.Ownership_ID
    : (propertyChanged && updates.Ownership_ID === undefined ? "" : existingOwn);
  let finalOwnerId = patch.OwnerID !== undefined
    ? patch.OwnerID
    : (propertyChanged && updates.OwnerID === undefined ? "" : existingOwner);

  if (nextRole === "Resident") {
    if (!finalPropertyId) throw new Error("Select an active property for this Resident.");
    const verified = validatePropertyOwnershipRelation_(societySs, finalPropertyId, finalOwnershipId, finalOwnerId, {
      requireExplicitIfMultiple: true
    });
    if (verified.propertyId) patch.PropertyID = verified.propertyId;
    if (verified.ownershipId && (verified.ownershipId !== existingOwn || patch.Ownership_ID !== undefined || propertyChanged)) {
      patch.Ownership_ID = verified.ownershipId;
    }
    if (verified.ownerId && (verified.ownerId !== existingOwner || patch.OwnerID !== undefined || propertyChanged)) {
      patch.OwnerID = verified.ownerId;
    }
  } else if (finalPropertyId && (patch.PropertyID !== undefined || patch.Ownership_ID !== undefined || patch.OwnerID !== undefined)) {
    const verified = validatePropertyOwnershipRelation_(societySs, finalPropertyId, finalOwnershipId, finalOwnerId, {
      allowPartialMissing: !finalOwnershipId
    });
    if (verified && verified.ownerId && !finalOwnerId && finalOwnershipId) {
      patch.OwnerID = verified.ownerId;
    }
  }

  if(!Object.keys(patch).length)throw new Error("No editable fields were supplied.");
  patch.Last_Updated_By=session.userId;patch.Last_Updated_At=new Date();
  updateByHeaders_(context.usersSheet,user.__row,patch,["Society_Code","Login_ID","UserID","Password_Salt","Password_Hash"]);
  syncSocietyUserMasterRow_(
    session.databaseId,
    Object.assign({}, user, patch, { UserID: userId }),
    { allowExplicitMappingClear: allowExplicitClear }
  );
  invalidateSessionUserCache_(session.societyCode,userId);
  logMappingAudit_("ADMIN_UPDATE_USER_MAPPING", {
    actor: session.userId,
    userId: userId,
    societyCode: session.societyCode,
    role: nextRole,
    before: { PropertyID: existingProp, Ownership_ID: existingOwn, OwnerID: existingOwner },
    after: {
      PropertyID: patch.PropertyID !== undefined ? patch.PropertyID : existingProp,
      Ownership_ID: patch.Ownership_ID !== undefined ? patch.Ownership_ID : existingOwn,
      OwnerID: patch.OwnerID !== undefined ? patch.OwnerID : existingOwner
    },
    explicitClear: allowExplicitClear
  });
  auditEvent_(session,"UPDATE","Society User Access",userId,"User account profile/role updated",user,patch);
  return json_({status:"success",message:"User account updated.",data:{userId,updates:patch}});
}

function adminSetUserStatus_(session,body){
  requireRole_(session,["Admin"]);const userId=cleanText_(body.userId,100),status=String(body.status||"");
  if(!["Active","Inactive"].includes(status))throw new Error("Status must be Active or Inactive.");
  if(userId===session.userId&&status==="Inactive")throw new Error("You cannot deactivate your own account.");
  const context=societyAndUsers_(session.societyCode),user=context.rows.find(x=>String(x.UserID||x.Access_ID)===userId);
  if(!user)throw new Error("User account not found.");
  updateByHeaders_(context.usersSheet,user.__row,{Account_Status:status,Last_Updated_By:session.userId,Last_Updated_At:new Date()},["Society_Code","Login_ID","UserID","Password_Salt","Password_Hash"]);
  syncSocietyUserMasterRow_(session.databaseId, Object.assign({}, user, { UserID: userId, Account_Status: status }));
  invalidateSessionUserCache_(session.societyCode,userId);
  auditEvent_(session,status==="Inactive"?"CANCEL":"UPDATE","Society User Access",userId,"Account status changed to "+status,user,{Account_Status:status});
  return json_({status:"success",message:"User account status updated to "+status+"."});
}

function adminApproveUser_(session,body) {
  requireRole_(session,["Admin"]);
  const {society,usersSheet,rows} = societyAndUsers_(session.societyCode);
  const user = rows.find(r => String(r.UserID || r.Access_ID) === String(body.userId));
  if (!user) throw new Error("User not found.");
  const role = normalizeRole_(user.Role);
  if (!["Committee","Accountant","Resident"].includes(role)) throw new Error("Admin account cannot be approved through this action.");
  const patch = { Role:role, Account_Status:"Active", Approved_At:new Date(), Approved_By:session.userId };
  if (role === "Resident" && String(user.PropertyID || "").trim() && !String(user.Ownership_ID || "").trim()) {
    const resolvedOwn = resolveResidentOwnership_(society, user.PropertyID, "", user.OwnerID);
    if (resolvedOwn.ownershipId) patch.Ownership_ID = resolvedOwn.ownershipId;
    if (resolvedOwn.ownerId) patch.OwnerID = resolvedOwn.ownerId;
  }
  updateByHeaders_(usersSheet,user.__row,patch,["Society_Code","Login_ID","UserID","Password_Salt","Password_Hash"]);
  syncSocietyUserMasterRow_(session.databaseId, Object.assign({}, user, patch, { UserID: String(user.UserID || user.Access_ID || body.userId) }));
  invalidateSessionUserCache_(session.societyCode,body.userId);
  audit_(session,"USER_APPROVED",body.userId,"User account activated");
  return json_({status:"success",message:"User approved and activated."});
}
function adminRejectUser_(session,body) {
  requireRole_(session,["Admin"]);
  const {usersSheet,rows} = societyAndUsers_(session.societyCode);
  const user = rows.find(r => String(r.UserID || r.Access_ID) === String(body.userId));
  if (!user || normalizeRole_(user.Role) === "Admin") throw new Error("User not found or cannot be rejected.");
  setCell_(usersSheet,user.__row,"Account_Status","Rejected");
  syncSocietyUserMasterRow_(session.databaseId, Object.assign({}, user, { UserID: String(user.UserID || user.Access_ID || body.userId), Account_Status: "Rejected" }));
  invalidateSessionUserCache_(session.societyCode,body.userId);
  audit_(session,"USER_REJECTED",body.userId,cleanText_(body.reason,250));
  return json_({status:"success",message:"User request rejected."});
}
function adminSetKycStatus_(session,body) {
  requireRole_(session,["Admin"]);
  const status=String(body.status||"");
  if(!["Verified","Rejected","Under Review"].includes(status)) throw new Error("Invalid KYC status.");
  const {usersSheet,rows}=societyAndUsers_(session.societyCode);
  const user=rows.find(r=>String(r.UserID || r.Access_ID)===String(body.userId));
  if(!user) throw new Error("User not found.");
  setCell_(usersSheet,user.__row,"KYC_Status",status);
  invalidateSessionUserCache_(session.societyCode,body.userId);
  audit_(session,"KYC_STATUS_UPDATED",body.userId,"KYC status: "+status);
  return json_({status:"success",message:"KYC status updated to "+status+"."});
}

function updateMyProfile_(session,body) {
  enterRequestContext_();
  try {
    const {usersSheet,rows} = societyAndUsers_(session.societyCode);
    const user = rows.find(r => String(r.UserID || r.Access_ID) === session.userId);
    if (!user) throw new Error("User record not found.");
    const name = cleanText_(body.fullName,100), email = cleanEmail_(body.email), mobile = cleanText_(body.mobile,20);
    if (!name || !email || !mobile) throw new Error("Name, valid email and mobile are required.");
    if (normalizeEmail_(user.Email_ID) !== email) throw new Error("Email changes require administrator verification. Contact your Admin to update your registered email.");

    const addr = cleanText_(body.address,250), emergency = cleanText_(body.emergencyContact,20);
    updateByHeaders_(usersSheet, user.__row, {
      Full_Name: name,
      Email_ID: email,
      Mobile_No: mobile,
      Profile_Address: addr,
      Emergency_Contact: emergency
    }, ["Society_Code","Login_ID","UserID","Role","Account_Status"]);
    const updated = Object.assign({},user,{Full_Name:name,Email_ID:email,Mobile_No:mobile,Profile_Address:addr,Emergency_Contact:emergency});
    syncSocietyUserMasterRow_(session.databaseId, Object.assign({}, updated, { UserID: session.userId }));
    invalidateSessionUserCache_(session.societyCode,session.userId);
    audit_(session,"PROFILE_UPDATED",session.userId,"Profile details updated");
    return json_({status:"success",message:"Profile updated.",profile:publicUser_(updated)});
  } finally {
    exitRequestContext_();
  }
}

function uploadKycDocument_(session,body) {
  const fileName = cleanText_(body.fileName,120), mime = String(body.mimeType || "");
  if (!CONFIG.ALLOWED_KYC_TYPES.includes(mime)) throw new Error("Only PDF, JPG and PNG documents are accepted.");
  const encoded = String(body.base64 || "").replace(/^data:[^;]+;base64,/,"");
  if (encoded.length > 7 * 1024 * 1024) throw new Error("File must be smaller than 5 MB.");
  const bytes = Utilities.base64Decode(encoded);
  if (!bytes.length || bytes.length > CONFIG.MAX_KYC_BYTES) throw new Error("File must be smaller than 5 MB.");
  const {usersSheet,rows,society} = societyAndUsers_(session.societyCode);
  const user = rows.find(r => String(r.UserID || r.Access_ID) === session.userId);
  if (!user) throw new Error("User record not found.");
  const root = createPrivateSocietyFolder_(session);
  if (root.getSharingAccess() !== DriveApp.Access.PRIVATE) throw new Error("KYC storage folder must be private. Remove public/link sharing from the configured Drive folder first.");
  const folderName = "KYC_" + session.societyCode;
  const folders = root.getFoldersByName(folderName);
  const folder = folders.hasNext() ? folders.next() : root.createFolder(folderName);
  const safeName = session.userId + "_" + Date.now() + "_" + fileName.replace(/[^\w.\-]/g,"_");
  const file = folder.createFile(Utilities.newBlob(bytes,mime,safeName));
  file.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
  const societyDb=SpreadsheetApp.openById(session.databaseId);let fileReg=societyDb.getSheetByName("_File Registry");if(!fileReg){fileReg=societyDb.insertSheet("_File Registry");fileReg.getRange(1,1,1,6).setValues([["File_ID","PropertyID","OwnerID","Category","Uploaded_By","Created_At"]]);fileReg.hideSheet();}fileReg.appendRow([file.getId(),String(user.PropertyID||""),"","KYC",session.userId,new Date()]);
  // Grant access only to uploader and active Admins of this society; never enable link/public sharing.
  if (session.email) { try { file.addViewer(session.email); } catch (e) {} }
  rows.filter(r => r.Role === "Admin" && String(r.Account_Status || "").trim().toLowerCase() === "active" && r.Email_ID)
    .forEach(r => { try { file.addViewer(String(r.Email_ID)); } catch (e) {} });
  const docs = parseJsonArray_(user.KYC_Documents);
  docs.push({fileId:file.getId(),fileName:safeName,mimeType:mime,uploadedAt:new Date().toISOString(),status:"Submitted"});
  setCell_(usersSheet,user.__row,"KYC_Documents",JSON.stringify(docs));
  setCell_(usersSheet,user.__row,"KYC_Status","Submitted");
  audit_(session,"KYC_UPLOADED",session.userId,"Private KYC document uploaded: "+safeName);
  return json_({status:"success",message:"Document uploaded privately. Contact Admin if verification is required.",documents:docs.map(d=>({fileName:d.fileName,uploadedAt:d.uploadedAt,status:d.status}))});
}

function forgotPasswordRequest_(body) {
  const code = normalizeSociety_(body.societyCode);
  const loginId = normalizeLogin_(body.loginId);
  const email = normalizeEmail_(body.email);
  if (!code || !loginId || !email) {
    throw new Error("Society Code, Login ID and registered email are required.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }

  const cache = CacheService.getScriptCache();
  const throttle = "OTP_REQ_" + sha256_(code + "|" + loginId);
  if (cache.get(throttle)) {
    throw new Error("Please wait before requesting another code.");
  }

  if (typeof MailApp !== "undefined" && typeof MailApp.getRemainingDailyQuota === "function") {
    let remainingQuota = 1;
    try {
      remainingQuota = Number(MailApp.getRemainingDailyQuota());
    } catch (quotaErr) {
      remainingQuota = 1;
    }
    if (!isNaN(remainingQuota) && remainingQuota <= 0) {
      logAuthDiagnostic_("FORGOT_PWD_QUOTA_EXCEEDED", { societyCode: code, outcome: "ERROR", reason: "Daily mail quota exhausted" });
      throw new Error("Daily email quota exceeded. Please try again later or contact your Society Admin.");
    }
  }

  // Set cooldown before lookup/sending to block rapid duplicate clicks.
  cache.put(throttle, "1", 60);

  let user = null;
  let society = null;
  try {
    const context = loginContext_(code, loginId);
    society = context && context.society;
    user = context && context.user;
  } catch (lookupErr) {
    user = null;
  }

  const isActive = user && String(rowField_(user, ["Account_Status", "Account Status"]) || "").trim().toLowerCase() === "active";
  let registeredEmail = user ? normalizeEmail_(rowField_(user, ["Email_ID", "Email ID", "Email"])) : "";
  if (isActive && !registeredEmail && society && society.Database_ID) {
    try {
      const enriched = enrichUserWithSocietyMaster_(society.Database_ID, user);
      registeredEmail = normalizeEmail_(rowField_(enriched, ["Email_ID", "Email ID", "Email"]));
    } catch (enrichErr) {}
  }

  // Always return the same confirmation response whether an account matches or not to prevent account enumeration.
  if (isActive && registeredEmail && registeredEmail === email) {
    const otp = String(parseInt(randomHex_(4), 16) % 900000 + 100000);
    const secret = randomHex_(16);
    const digest = sha256_(secret + otp);
    const otpKey = "PWD_OTP_" + sha256_(code + "|" + loginId);
    const userId = String(rowField_(user, ["UserID", "User_ID", "Access_ID"]) || "").trim();
    const societyLabel = String((society && society.Society_Name) || code).trim();

    cache.put(otpKey, JSON.stringify({ digest, secret, userId, email, attempts: 0 }), CONFIG.OTP_TTL_SECONDS);

    const plainBody =
      "Hello,\n\n" +
      "Your ABAS SATHI (" + societyLabel + ") password reset verification code is: " + otp + "\n\n" +
      "This code expires in 10 minutes and can only be used once.\n" +
      "If you did not request a password reset, please ignore this email.\n\n" +
      "- ABAS SATHI Security";
    const htmlBody =
      "<div style=\"font-family:Arial,sans-serif;color:#29352D;line-height:1.5;max-width:520px;\">" +
      "<h2 style=\"color:#536B4D;margin-bottom:8px;\">ABAS SATHI Password Reset</h2>" +
      "<p>Society: <strong>" + societyLabel.replace(/[<>&]/g, "") + "</strong></p>" +
      "<p>Use the verification code below to reset your password:</p>" +
      "<div style=\"font-size:28px;font-weight:700;letter-spacing:6px;padding:12px 18px;background:#F7F4EC;border:1px solid #E8E1D4;border-radius:8px;display:inline-block;margin:8px 0;color:#29352D;\">" + otp + "</div>" +
      "<p style=\"font-size:13px;color:#555;\">This code expires in 10 minutes and can only be used once.</p>" +
      "<p style=\"font-size:12px;color:#777;\">If you did not request this password reset, you can safely ignore this email.</p>" +
      "</div>";

    try {
      MailApp.sendEmail({
        to: email,
        name: "ABAS SATHI",
        subject: "ABAS SATHI Password Reset Verification Code",
        body: plainBody,
        htmlBody: htmlBody
      });
      logAuthDiagnostic_("FORGOT_PWD_EMAIL_SENT", { societyCode: code, userId, outcome: "SENT" });
    } catch (mailErr) {
      cache.remove(otpKey);
      cache.remove(throttle);
      logAuthDiagnostic_("FORGOT_PWD_MAIL_FAILED", { societyCode: code, userId, outcome: "ERROR", reason: "MailApp send failed" });
      throw new Error("Unable to send verification email right now. Please try again shortly.");
    }
  }

  return json_({
    status: "success",
    message: "If an account exists for these details, a verification code has been sent to your registered email shortly. Please check your Inbox and Spam folder."
  });
}

function forgotPasswordVerify_(body) {
  const code = normalizeSociety_(body.societyCode);
  const loginId = normalizeLogin_(body.loginId);
  const otp = String(body.otp || "").trim();
  const password = String(body.newPassword || "");
  if (!code || !loginId) throw new Error("Society Code and Login ID are required.");
  if (!/^\d{6}$/.test(otp)) throw new Error("Incorrect verification code.");
  validatePassword_(password);

  const cache = CacheService.getScriptCache();
  const usedKey = "PWD_OTP_USED_" + sha256_(code + "|" + loginId + "|" + otp);
  if (cache.get(usedKey)) {
    throw new Error("This verification code has already been used. Please request a new code.");
  }

  const key = "PWD_OTP_" + sha256_(code + "|" + loginId);
  const raw = cache.get(key);
  if (!raw) throw new Error("Verification code has expired or is invalid. Please request a new code.");

  const rec = JSON.parse(raw);
  if (rec.attempts >= 5) {
    cache.remove(key);
    throw new Error("Too many incorrect attempts. Request a new code.");
  }
  if (!constantTimeEqual_(sha256_(rec.secret + otp), rec.digest)) {
    rec.attempts++;
    cache.put(key, JSON.stringify(rec), CONFIG.OTP_TTL_SECONDS);
    throw new Error("Incorrect verification code.");
  }

  const context = loginContext_(code, loginId);
  const usersSheet = context && context.usersSheet;
  const user = context && context.user;
  const matchedUserId = user ? String(rowField_(user, ["UserID", "User_ID", "Access_ID"]) || "").trim() : "";
  if (!user || matchedUserId !== rec.userId || String(rowField_(user, ["Account_Status", "Account Status"]) || "").trim().toLowerCase() !== "active") {
    throw new Error("Account cannot be reset.");
  }

  const salt = randomHex_(24);
  setCell_(usersSheet, user.__row, "Password_Salt", salt);
  setCell_(usersSheet, user.__row, "Password_Hash", hashPassword_(salt, password));
  setCell_(usersSheet, user.__row, "Password_Changed_At", new Date());

  cache.remove(key);
  cache.put(usedKey, "1", CONFIG.OTP_TTL_SECONDS);
  cache.remove("LOGIN_FAIL_" + sha256_(code + "|" + loginId));
  invalidateSessionUserCache_(code, rec.userId);
  logAuthDiagnostic_("FORGOT_PWD_RESET_SUCCESS", { societyCode: code, userId: rec.userId, outcome: "UPDATED" });
  return json_({ status: "success", message: "Password reset successfully. Please sign in with your new password." });
}

// -----------------------------------------------------------------------------
// Version 5.3.1 — server-authoritative CRUD and financial operations.
// Every financial mutation runs under ScriptLock and writes an operation key.
// The operation ledger is an internal tab, not part of the resident UI.
// -----------------------------------------------------------------------------
const CRUD_MODULES = {
  properties:{sheet:"Property Master",id:"PropertyID",roles:["Admin"],resident:false},
  owners:{sheet:"Owner Master",id:"OwnerID",roles:["Admin","Committee"],resident:false},
  ownershipHistory:{sheet:"Ownership History",id:"Ownership_ID",roles:["Admin"],resident:false},
  rates:{sheet:"Rate Master",id:"RateID",roles:["Admin"],resident:false},
  expenseCategories:{sheet:"Expense Category Master",id:"Category_ID",roles:["Admin"],resident:false},
  bankAccounts:{sheet:"Bank Account Master",id:"BankAccount_ID",roles:["Admin","Accountant"],resident:false},
  activityRequests:{sheet:"Activity Request Register",id:"Request_ID",roles:["Admin","Committee","Accountant","Resident"],resident:true},
  notices:{sheet:"Notice Master",id:"Notice_ID",roles:["Admin","Committee"],resident:false},
  gallery:{sheet:"Gallery Master",id:"Gallery_ID",roles:["Admin","Committee"],resident:false},
  preventiveMaintenance:{sheet:"Preventive Maintenance Master",id:"Maintenance_ID",roles:["Admin","Committee"],resident:false},
  ratePropertyMapping:{sheet:"Rate Property Mapping",id:"Rate_Mapping_ID",roles:["Admin"],resident:false},
  propertyUtilityDetails:{sheet:"Property Utility Details",id:"Utility_ID",roles:["Admin","Accountant"],resident:false},
  financialYears:{sheet:"Financial Year Master",id:"FY_ID",roles:["Admin","Accountant"],resident:false},
  tenants:{sheet:"Tenant Master",id:"Tenant_ID",roles:["Admin","Committee"],resident:false},
  accountHeads:{sheet:"Account Head Master",id:"Account_ID",roles:["Admin","Accountant"],resident:false},
  rolePermissions:{sheet:"Role_Permission",id:"Permission_ID",roles:["Admin"],resident:false}
};
const FINANCE_ROLES={invoice:["Admin","Accountant"],paymentSubmit:["Admin","Accountant","Resident"],paymentVerify:["Admin","Accountant"],expenseCreate:["Admin","Accountant"],expenseApprove:["Admin","Committee"],expensePay:["Admin","Accountant"]};

function societySheet_(session,name){
  const ss=openSsCached_(session.databaseId);
  const aliases={"Invoice_Register":["Invoice_Register","Invoice Register"]};
  const names=aliases[name]||[name];
  for(let i=0;i<names.length;i++){const sh=ss.getSheetByName(names[i]);if(sh)return {ss,sh};}
  throw new Error("Required society sheet is missing: "+name);
}
function headerMap_(sh){
  const sk=sheetCacheId_(sh);
  if(sk&&_EXEC_CTX.depth>0&&_EXEC_CTX.headers[sk])return _EXEC_CTX.headers[sk];
  let heads;
  if(sk&&_EXEC_CTX.depth>0&&_EXEC_CTX.rawValues[sk]&&_EXEC_CTX.rawValues[sk].length){
    heads=_EXEC_CTX.rawValues[sk][0].map(v=>String(v).trim());
  } else {
    const n=sh.getLastColumn();
    if(!n)throw new Error("Sheet has no header row.");
    heads=sh.getRange(1,1,1,n).getValues()[0].map(v=>String(v).trim());
  }
  if(!heads||!heads.length)throw new Error("Sheet has no header row.");
  if(sk&&_EXEC_CTX.depth>0)_EXEC_CTX.headers[sk]=heads;
  return heads;
}
function operationLedger_(ss){
  let sh=ss.getSheetByName("_Operation Ledger");
  if(!sh){sh=ss.insertSheet("_Operation Ledger");sh.getRange(1,1,1,6).setValues([["Operation_ID","Action","Record_ID","Status","Result_JSON","Created_At"]]);sh.hideSheet();}
  return sh;
}
function findOperation_(sh,key){const last=sh.getLastRow();if(last<2)return null;const hits=sh.getRange(2,1,last-1,1).createTextFinder(String(key)).matchCase(true).matchEntireCell(true).findAll();if(!hits.length)return null;const row=hits[0].getRow(),v=sh.getRange(row,1,1,6).getValues()[0];return {row,status:String(v[3]||""),result:String(v[4]||"")};}
function findOperationByActionRecord_(sh,action,recordId){const last=sh.getLastRow();if(last<2)return null;const vals=sh.getRange(2,1,last-1,6).getValues();for(let i=0;i<vals.length;i++){if(String(vals[i][1])===String(action)&&String(vals[i][2])===String(recordId))return {row:i+2,status:String(vals[i][3]),result:String(vals[i][4]||"")};}return null;}
function requireOperationId_(body){const id=cleanText_(body.requestId||body.idempotencyKey,100);if(!id||id.length<12)throw new Error("A unique requestId (minimum 12 characters) is required.");return id;}
function writeOperation_(sh,key,action,recordId,status,result){
  const existing=findOperation_(sh,key),payload=JSON.stringify(result||{});
  if(existing){sh.getRange(existing.row,2,1,5).setValues([[action,recordId,status,payload,new Date()]]);}
  else {const row=sh.getLastRow()+1;sh.getRange(row,1,1,6).setValues([[key,action,recordId,status,payload,new Date()]]);}
}
function receiptFyCode_(dateValue){
  const fallback=fundTodayKey_();
  const parsed=dateValue?fundDateKey_(dateValue):"";
  const key=/^\d{4}-\d{2}-\d{2}$/.test(parsed)?parsed:fallback;
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  let year,month;
  if(m){year=Number(m[1]);month=Number(m[2]);}
  else{const now=new Date();year=now.getFullYear();month=now.getMonth()+1;}
  if(!isFinite(year)||!isFinite(month)||month<1||month>12){const now=new Date();year=now.getFullYear();month=now.getMonth()+1;}
  const fyStart=month>=4?year:year-1;
  const fyEnd=fyStart+1;
  return String(fyStart)+"-"+String(((fyEnd%100)+100)%100).padStart(2,"0");
}
function nextReceiptNumber_(sh, receiptDate){
  const headers=headerMap_(sh),col=headers.indexOf("Receipt_Number");
  if(col<0)throw new Error("Fund Inflow Register is missing Receipt_Number column.");
  const fyCode=receiptFyCode_(receiptDate);
  const prefix="RCT-"+fyCode+"-";
  const dateCol=headers.indexOf("Date_Of_Received");
  const createdCol=headers.indexOf("Created_At");
  const fyStartYear=fyCode.slice(0,4);
  let max=0;
  const existingReceiptNos = {};
  if(sh.getLastRow()>1){
    const lastCol=Math.max(col,dateCol,createdCol)+1;
    const vals=sh.getRange(2,1,sh.getLastRow()-1,lastCol).getDisplayValues();
    vals.forEach(r=>{
      const v=String(r[col]||"").trim();
      if(!v)return;
      existingReceiptNos[v.toUpperCase()]=true;
      if(v.indexOf(prefix)===0){
        const suffix=v.slice(prefix.length).trim();
        if(/^\d+$/.test(suffix)){
          const n=parseInt(suffix,10);
          if(Number.isFinite(n))max=Math.max(max,n);
        }
        return;
      }
      const legacyMatch=/^RCT-(\d{4})-(\d+)$/.exec(v);
      if(legacyMatch){
        const rowDateRaw=(dateCol>=0?r[dateCol]:"")||(createdCol>=0?r[createdCol]:"");
        const rowFy=rowDateRaw?receiptFyCode_(rowDateRaw):(legacyMatch[1]===fyStartYear?fyCode:"");
        if(rowFy===fyCode){
          const n=parseInt(legacyMatch[2],10);
          if(Number.isFinite(n))max=Math.max(max,n);
        }
      }
    });
  }
  let candidateNum = max + 1;
  let candidate = prefix + String(candidateNum).padStart(6, "0");
  while (existingReceiptNos[candidate.toUpperCase()]) {
    candidateNum += 1;
    candidate = prefix + String(candidateNum).padStart(6, "0");
  }
  return candidate;
}
function nextUniqueTransactionId_(sh) {
  const headers = headerMap_(sh), col = headers.indexOf("Transaction_ID");
  const existing = {};
  if (col >= 0 && sh.getLastRow() > 1) {
    sh.getRange(2, col + 1, sh.getLastRow() - 1, 1).getDisplayValues().forEach(r => {
      const v = String(r[0] || "").trim().toUpperCase();
      if (v) existing[v] = true;
    });
  }
  for (let i = 0; i < 12; i++) {
    const candidate = "TXN-" + randomHex_(8).toUpperCase();
    if (!existing[candidate]) return candidate;
  }
  return "TXN-" + Date.now().toString(36).toUpperCase() + randomHex_(4).toUpperCase();
}
function rowById_(sh,idHeader,id){const h=headerMap_(sh),c=h.indexOf(idHeader);if(c<0)throw new Error("Missing key column: "+idHeader);const last=sh.getLastRow();if(last<2)return null;const vals=sh.getRange(2,c+1,last-1,1).getDisplayValues();for(let i=0;i<vals.length;i++)if(String(vals[i][0])===String(id))return {row:i+2,headers:h,values:sh.getRange(i+2,1,1,h.length).getValues()[0]};return null;}
function objectFromRow_(headers,values){const o={};headers.forEach((h,i)=>{if(h)o[h]=values[i] instanceof Date?values[i].toISOString():values[i];});return o;}
function assertPropertyAccess_(session,propertyId){
  if(session.role==="Resident"&&String(propertyId||"").trim().toUpperCase()!==String(session.propertyId||"").trim().toUpperCase())
    throw new Error("You may access records only for your linked property.");
}
function assertOwnership_(session,propertyId,ownershipId,ownerId){
  assertPropertyAccess_(session,propertyId);
  const norm=v=>String(v==null?"":v).trim().toUpperCase();
  const pid=cleanText_(propertyId,80);
  const oid=cleanText_(ownershipId,80);
  const reqOwnerId=cleanText_(ownerId,80);
  if(!pid)throw new Error("PropertyID is required.");
  if(!oid)throw new Error("Ownership_ID is required.");
  const propSh=societySheet_(session,"Property Master").sh;
  const propRows=sheetObjects_(propSh);
  const propMatch=propRows.find(p=>norm(rowField_(p,["PropertyID","Property_ID","Property ID"]))===norm(pid));
  if(!propMatch)throw new Error("Invalid PropertyID: "+pid+" was not found in Property Master.");
  const {sh}=societySheet_(session,"Ownership History");
  const rows=sheetObjects_(sh);
  const ownershipMatches=rows.filter(r=>norm(r.Ownership_ID)===norm(ownershipId)||norm(rowField_(r,["Ownership_ID","OwnershipID","Ownership ID"]))===norm(oid));
  if(!ownershipMatches.length)throw new Error("Invalid Ownership_ID: "+oid+" was not found in Ownership History.");
  const match=ownershipMatches.find(r=>norm(rowField_(r,["PropertyID","Property_ID","Property ID"]))===norm(pid));
  if(!match)throw new Error("Ownership_ID "+oid+" does not belong to PropertyID "+pid+".");
  const matchedOwnerId=cleanText_(rowField_(match,["OwnerID","Owner_ID","Owner ID"]),80);
  if(reqOwnerId&&norm(matchedOwnerId)!==norm(reqOwnerId))throw new Error("OwnerID "+reqOwnerId+" does not match Ownership_ID "+oid+".");
  if(session.role==="Resident"&&!["CURRENT","ACTIVE"].includes(norm(rowField_(match,["Ownership_Status","Ownership Status"]))))throw new Error("Residents may submit payments only for the current ownership period.");
  const canonicalPid=cleanText_(rowField_(propMatch,["PropertyID","Property_ID","Property ID"])||pid,80);
  const canonicalOid=cleanText_(rowField_(match,["Ownership_ID","OwnershipID","Ownership ID"])||oid,80);
  return Object.assign({},match,{PropertyID:canonicalPid,Ownership_ID:canonicalOid,OwnerID:matchedOwnerId});
}
function normalizeHeaderKeyToken_(h){return String(h||"").trim().toLowerCase().replace(/[^a-z0-9]/g,"");}
const HEADER_CANONICAL_OBJ_KEYS_={
  propertyid:["PropertyID","Property_ID","Property ID"],
  ownershipid:["Ownership_ID","OwnershipID","Ownership ID"],
  ownerid:["OwnerID","Owner_ID","Owner ID"],
  transactionid:["Transaction_ID","TransactionID","Txn_ID"],
  receiptnumber:["Receipt_Number","Receipt_No","ReceiptNo"],
  dateofreceived:["Date_Of_Received","Date_of_Received","Date_Of_Receipt","Receipt_Date"],
  flatno:["Flat No.","Flat_No","Flat No","FlatNo"],
  ownername:["Owner Name","Owner_Name","OwnerName"],
  receivedamount:["Received_Amount","Received Amount"],
  receivedmode:["Received_Mode","Received Mode"],
  receivedreference:["Received_Reference","Received Reference"],
  bankaccount:["Bank_Account","Bank Account"],
  unallocatedamount:["Unallocated_Amount","Unallocated Amount"],
  filereference:["File_Reference","File Reference"],
  createdby:["Created_By","Created By"],
  createdat:["Created_At","Created At"],
  receiptstatus:["Receipt_Status","Receipt Status"]
};
function resolveObjectValueForHeader_(obj,header){
  if(!obj)return {found:false,value:""};
  if(Object.prototype.hasOwnProperty.call(obj,header))return {found:true,value:obj[header]};
  const tok=normalizeHeaderKeyToken_(header);
  if(!tok)return {found:false,value:""};
  const aliases=HEADER_CANONICAL_OBJ_KEYS_[tok];
  if(aliases){
    for(let i=0;i<aliases.length;i++){
      if(Object.prototype.hasOwnProperty.call(obj,aliases[i]))return {found:true,value:obj[aliases[i]]};
    }
  }
  const keys=Object.keys(obj);
  for(let i=0;i<keys.length;i++){
    if(normalizeHeaderKeyToken_(keys[i])===tok)return {found:true,value:obj[keys[i]]};
  }
  return {found:false,value:""};
}
function appendByHeaders_(sh,obj){
  const h=headerMap_(sh);
  const row=h.map(k=>{const hit=resolveObjectValueForHeader_(obj,k);return hit.found?hit.value:"";});
  sh.getRange(sh.getLastRow()+1,1,1,h.length).setValues([row]);
  invalidateExecSheetCache_(sh);
}
function appendBatchByHeaders_(sh,objs){
  if(!Array.isArray(objs)||!objs.length)return;
  const h=headerMap_(sh);
  const rows=objs.map(obj=>h.map(k=>{const hit=resolveObjectValueForHeader_(obj,k);return hit.found?hit.value:"";}));
  sh.getRange(sh.getLastRow()+1,1,rows.length,h.length).setValues(rows);
  invalidateExecSheetCache_(sh);
}
function updateByHeaders_(sh,row,obj,immutable){
  const h=headerMap_(sh),old=sh.getRange(row,1,1,h.length).getValues()[0];
  const blocked=(immutable||[]);
  const blockedTokens=blocked.map(normalizeHeaderKeyToken_);
  const next=old.slice();
  h.forEach((key,i)=>{if(blocked.indexOf(key)>=0||blockedTokens.indexOf(normalizeHeaderKeyToken_(key))>=0)return;const hit=resolveObjectValueForHeader_(obj,key);if(hit.found)next[i]=hit.value;});
  sh.getRange(row,1,1,h.length).setValues([next]);
  invalidateExecSheetCache_(sh);
}
function updateRowWithHeaders_(sh,h,row,obj,immutable,currentRowValues){
  const old=Array.isArray(currentRowValues)?currentRowValues:sh.getRange(row,1,1,h.length).getValues()[0];
  const blocked=(immutable||[]);
  const blockedTokens=blocked.map(normalizeHeaderKeyToken_);
  const next=old.slice();
  h.forEach((key,i)=>{if(blocked.indexOf(key)>=0||blockedTokens.indexOf(normalizeHeaderKeyToken_(key))>=0)return;const hit=resolveObjectValueForHeader_(obj,key);if(hit.found)next[i]=hit.value;});
  sh.getRange(row,1,1,h.length).setValues([next]);
  invalidateExecSheetCache_(sh);
}
function actionMapForModuleWrite_(action){return ({create:"Can_Create",update:"Can_Edit",cancel:"Can_Delete"})[action]||"Can_View";}
function requireModuleWrite_(session,mod,action,body){
  const viewSession=resolveViewSession_(session,body);
  const cfg=CRUD_MODULES[mod];if(!cfg)throw new Error("Unsupported module.");
  if(viewSession.adminResidentPreview)throw new Error("Resident Preview Mode is read-only for Admin. Switch back to Admin view to perform actions.");
  if(mod==="rolePermissions"){requireRole_(viewSession,["Admin"]);requirePermission_(viewSession,"Role Permission Management",actionMapForModuleWrite_(action),"Admin");return cfg;}
  if(mod==="activityRequests"&&body&&body.viewAsResident){if(!["Committee","Accountant"].includes(session.role)||!session.propertyId||!session.ownershipId)throw new Error("Resident preview requires a linked PropertyID and Ownership_ID.");requirePermission_(session,"Activity Requests",action==="create"?"Can_Create":"Can_Edit","Resident");return cfg;}
  if(mod==="ownershipHistory"&&action==="update"&&(viewSession.role==="Resident"||(body&&body.viewAsResident))){const effRole=(body&&body.viewAsResident)?(["Committee","Accountant"].includes(session.role)?"Resident":""):"Resident";if(!effRole)throw new Error("Permission denied.");if(!hasModuleReadPermission_(viewSession,"ownershipHistory","Resident"))throw new Error("Permission denied by Role_Permission configuration.");return cfg;}
  if(cfg.roles.indexOf(viewSession.role)<0)throw new Error("Permission denied.");
  if(mod==="bankAccounts"&&viewSession.role==="Committee")throw new Error("Bank account details are restricted.");
  const permissionModule=PERMISSION_MODULE_MAP_[mod]||mod;
  const actionMap={create:"Can_Create",update:mod==="activityRequests"&&body&&Object.prototype.hasOwnProperty.call(body.record||{},"Request_Status")?"Can_Approve":"Can_Edit",cancel:"Can_Delete"};
  requirePermission_(viewSession,permissionModule,actionMap[action]||"Can_View",viewSession.role);
  return cfg;
}
function deleteRolePermission_(session,body){
  requireRole_(session,["Admin"]);requirePermission_(session,"Role Permission Management","Can_Delete");const permissionId=cleanText_(body.permissionId,100);if(!permissionId)throw new Error("Permission_ID is required.");
  const ss=SpreadsheetApp.openById(session.databaseId),sh=ensureRolePermissionSheet_(ss),found=rowById_(sh,"Permission_ID",permissionId);if(!found)throw new Error("Permission record not found.");
  const old=objectFromRow_(found.headers,found.values);if(String(old.Role)==="Admin"&&String(old.Module_Name)==="Role Permission Management")throw new Error("The Admin Role Permission Management record is protected from deletion.");const lock=LockService.getScriptLock();lock.waitLock(10000);try{sh.deleteRow(found.row);clearRolePermissionCache_(session.societyCode);auditEvent_(session,"DELETE","Role_Permission",permissionId,"Permission row deleted",old,"");return json_({status:"success",data:{permissionId}});}finally{lock.releaseLock();}
}
function safeRecord_(input,headers){const out={};const forbidden=["Society_Code","Password_Salt","Password_Hash","Created_By","Created_At","Approved_By","Approved_At","Cancelled_By","Cancelled_At","Current_Balance","Owner_Status","Paid_Amount","Outstanding_Amount","Receipt_Number","Voucher_No","Invoice_Number"];Object.keys(input||{}).forEach(k=>{if(headers.indexOf(k)>=0&&forbidden.indexOf(k)<0&&k.indexOf("__")!==0)out[k]=input[k];});return out;}


function validateMasterRecord_(session,mod,record,recordId){
  const ss=openSsCached_(session.databaseId),rows=(sheet)=>{if(MASTER_SHEET_SET_.has(sheet))return cachedMasterSheetObjects_(ss,session.societyCode,sheet,false);const sh=ss.getSheetByName(sheet);if(!sh)throw new Error("Required sheet is missing: "+sheet);return sheetObjects_(sh);};
  const nonblank=(key,label)=>{if(!String(record[key]||"").trim())throw new Error(label+" is required.");};
  if(mod==="properties"){
    nonblank("Flat_No","Flat number");
    if(rows("Property Master").some(x=>String(x.PropertyID)!==String(recordId||record.PropertyID||"")&&String(x.Flat_No).toLowerCase()===String(record.Flat_No).toLowerCase()))throw new Error("This flat number already exists.");
  } else if(mod==="owners") nonblank("Owner_Name","Owner name");
  else if(mod==="ownershipHistory"){
    nonblank("PropertyID","Property");nonblank("OwnerID","Owner");nonblank("Ownership_Start_Date","Ownership start date");
    if(!rows("Property Master").some(x=>String(x.PropertyID)===String(record.PropertyID)&&String(x.Property_Status||"Active")==="Active"))throw new Error("Selected property does not exist or is inactive.");
    if(!rows("Owner Master").some(x=>String(x.OwnerID)===String(record.OwnerID)&&String(x.Owner_Status||"Active")==="Active"))throw new Error("Selected owner does not exist or is inactive.");
    const from=String(record.Ownership_Start_Date).slice(0,10),to=String(record.Ownership_End_Date||"").slice(0,10);
    if(to&&to<from)throw new Error("Ownership end date cannot be earlier than start date.");
    const shareKey=Object.keys(record).find(k=>/share/i.test(k));
    if(shareKey&&record[shareKey]!==""&&(Number(record[shareKey])<0||Number(record[shareKey])>100))throw new Error("Ownership share must be between 0 and 100 percent.");
    if(String(record.Ownership_Status)==="Current"&&shareKey){
      const sum=rows("Ownership History").filter(x=>String(x.PropertyID)===String(record.PropertyID)&&String(x.Ownership_Status)==="Current"&&String(x.Ownership_ID)!==String(recordId||record.Ownership_ID||"")).reduce((a,x)=>a+Number(x[shareKey]||0),0)+Number(record[shareKey]||0);
      if(sum>100.0001)throw new Error("Combined current ownership share cannot exceed 100 percent.");
    }
  } else if(mod==="rates"){
    nonblank("Purpose","Rate purpose");nonblank("Effective_From","Effective From");
    const rate=Number(record.Rate_Per_SqFt_Unit||record.Rate||0);if(!isFinite(rate)||rate<=0)throw new Error("Rate must be greater than zero.");
    if(record.Effective_To&&String(record.Effective_To).slice(0,10)<String(record.Effective_From).slice(0,10))throw new Error("Effective To cannot be earlier than Effective From.");
  } else if(mod==="bankAccounts"){
    nonblank("Bank_Name","Bank name");nonblank("Account_Number","Account number");
    if(rows("Bank Account Master").some(x=>String(x.BankAccount_ID)!==String(recordId||record.BankAccount_ID||"")&&String(x.Account_Number)===String(record.Account_Number)))throw new Error("This bank account number is already registered.");
  } else if(mod==="tenants"){
    nonblank("PropertyID","Property");nonblank("Tenant_Name","Tenant name");
    if(!rows("Property Master").some(x=>String(x.PropertyID)===String(record.PropertyID)&&String(x.Property_Status||"Active")==="Active"))throw new Error("Selected property does not exist or is inactive.");
  } else if(mod==="ratePropertyMapping"){
    nonblank("RateID","Rate");nonblank("PropertyID","Property");
    if(!rows("Rate Master").some(x=>String(x.RateID)===String(record.RateID)&&String(x.Status||"Active")==="Active"))throw new Error("Selected rate does not exist or is inactive.");
    if(!rows("Property Master").some(x=>String(x.PropertyID)===String(record.PropertyID)&&String(x.Property_Status||"Active")==="Active"))throw new Error("Selected property does not exist or is inactive.");
  } else if(mod==="propertyUtilityDetails"){
    nonblank("PropertyID","Property");if(!rows("Property Master").some(x=>String(x.PropertyID)===String(record.PropertyID)&&String(x.Property_Status||"Active")==="Active"))throw new Error("Selected property does not exist or is inactive.");
  } else if(mod==="financialYears"){
    nonblank("FY_Name","Financial year name");nonblank("Start_Date","Start date");nonblank("End_Date","End date");
    if(String(record.End_Date).slice(0,10)<String(record.Start_Date).slice(0,10))throw new Error("Financial year end date must be after start date.");
  } else if(mod==="accountHeads"){nonblank("Account_Name","Account name");nonblank("Account_Type","Account type");}
  else if(mod==="expenseCategories")nonblank("Category_Name","Expense category");
  else if(mod==="notices")nonblank("Notice_Title","Notice title");
  else if(mod==="gallery")nonblank("Event_Name","Event name");
  else if(mod==="preventiveMaintenance")nonblank("Asset_Name","Asset name");
  else if(mod==="activityRequests")nonblank("Subject","Request subject");
}

function validateRolePermissionRecord_(record,permissionSheet,skipId){
  if(!["Admin","Committee","Accountant","Resident"].includes(String(record.Role||"")))throw new Error("Role is invalid.");
  if(!ROLE_PERMISSION_MODULES_.includes(String(record.Module_Name||"")))throw new Error("Module_Name is invalid.");
  ["Can_View","Can_Create","Can_Edit","Can_Delete","Can_Approve"].forEach(k=>{record[k]=record[k]===true||String(record[k]||"").toLowerCase()==="true"||String(record[k])==="1";});
  if(!String(record.Permission_ID||""))throw new Error("Permission_ID is required.");
  if(String(record.Role)==="Admin"&&String(record.Module_Name)==="Role Permission Management"&&(!record.Can_View||!record.Can_Create||!record.Can_Edit))throw new Error("Admin Role Permission Management View/Create/Edit permissions are protected to prevent lockout.");
  if(permissionSheet){const dup=sheetObjects_(permissionSheet).some(r=>String(r.Permission_ID)!==String(skipId||"")&&String(r.Role)===String(record.Role)&&String(r.Module_Name)===String(record.Module_Name));if(dup)throw new Error("A permission record already exists for this Role and Module.");}
}
function createRecord_(session,body){
  enterRequestContext_();
  try {
    const mod=String(body.module||""),cfg=requireModuleWrite_(session,mod,"create",body),id=requireOperationId_(body);if(mod==="activityRequests"&&body.viewAsResident){if(!["Committee","Accountant"].includes(session.role)||!session.propertyId||!session.ownershipId)throw new Error("Resident preview request requires your linked PropertyID and Ownership_ID.");requirePermission_(session,"Activity Requests","Can_Create","Resident");}
    const {ss,sh}=societySheet_(session,cfg.sheet);
    if(mod==="owners")ensureHeaders_(sh,["Owner_Status"]);
    const headers=headerMap_(sh),data=safeRecord_(body.record,headers);if(mod==="rolePermissions"){validateRolePermissionRecord_(data,sh);}
    if(mod==="ownershipHistory"){data.Ownership_Status="Current";delete data.Ownership_End_Date;}
    const recordId=cleanText_(body.record&&body.record[cfg.id]||((cfg.id||"REC").replace(/ID$/i,"")+"-"+randomHex_(8)),100);
    if(!data[cfg.id])data[cfg.id]=recordId;
    if(mod==="activityRequests"){data.Request_Date=data.Request_Date||new Date();data.Request_Status=data.Request_Status||"Pending";data.Assigned_To=data.Assigned_To||"Pending Assignment";data.Updated_At=new Date();}
    if(mod==="notices")data.Notice_Status=data.Notice_Status||"Draft";
    if(mod==="gallery"){data.Uploaded_By=session.userId;data.Uploaded_At=new Date();data.Status=data.Status||"Active";}
    if(mod==="owners")data.Owner_Status=data.Owner_Status||"Active";
    if(mod==="bankAccounts")data.Current_Balance=Number(data.Opening_Balance||0);
    if(cfg.resident){
      const norm=v=>String(v==null?"":v).trim().toUpperCase();
      if(session.role==="Resident"||body.viewAsResident&&mod==="activityRequests"){
        if(!String(session.propertyId||"").trim())throw new Error("Your PropertyID is not assigned.");
        if(!String(session.ownershipId||"").trim())throw new Error("Your Ownership_ID is not assigned.");
        if(data.PropertyID&&norm(data.PropertyID)!==norm(session.propertyId))throw new Error("You may access records only for your linked property.");
        const suppliedOwn=body.record&&body.record.Ownership_ID?String(body.record.Ownership_ID).trim():"";
        if(suppliedOwn&&norm(suppliedOwn)!==norm(session.ownershipId))throw new Error("You may submit requests only for your assigned Ownership_ID.");
        data.PropertyID=session.propertyId;
        const ownRows=sheetObjects_(societySheet_(session,"Ownership History").sh);
        const own=ownRows.find(x=>norm(rowField_(x,["PropertyID","Property_ID","Property ID"]))===norm(session.propertyId)&&["CURRENT","ACTIVE"].includes(norm(rowField_(x,["Ownership_Status","Ownership Status"])))&&norm(rowField_(x,["Ownership_ID","OwnershipID","Ownership ID"]))===norm(session.ownershipId));
        if(!own)throw new Error("No current ownership is linked to this property.");
        data.Ownership_ID=rowField_(own,["Ownership_ID","OwnershipID","Ownership ID"]);
        data.OwnerID=rowField_(own,["OwnerID","Owner_ID","Owner ID"]);
        data.Requested_By=session.userId;
        data.Request_Status="Pending";
      } else {
        assertPropertyAccess_(session,data.PropertyID);
      }
    }
    // Perform expensive cross-sheet validation before taking the global lock.
    // High-integrity uniqueness/ownership constraints are checked again inside it.
    validateMasterRecord_(session,mod,data,"");
    data.Created_By=session.userId;data.Created_At=new Date();

    const lock=LockService.getScriptLock();lock.waitLock(5000);
    let result;
    try{
      const ledger=operationLedger_(ss),prior=findOperation_(ledger,id);
      if(prior){if(prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});throw new Error("A previous operation with this requestId is incomplete; contact Admin.");}
      if(mod==="properties"||mod==="ownershipHistory"||mod==="bankAccounts")validateMasterRecord_(session,mod,data,"");
      if(cfg.id&&rowById_(sh,cfg.id,data[cfg.id]))throw new Error("Record already exists.");
      if(mod==="activityRequests")data.Request_Number=data.Request_Number||("REQ-"+new Date().getFullYear()+"-"+String(sh.getLastRow()).padStart(5,"0"));
      if(mod==="notices")data.Notice_Number=data.Notice_Number||("NOT-"+new Date().getFullYear()+"-"+String(sh.getLastRow()).padStart(4,"0"));
      writeOperation_(ledger,id,"createRecord",recordId,"STARTED",{});
      appendByHeaders_(sh,data);
      result={recordId,data};
      writeOperation_(ledger,id,"createRecord",recordId,"DONE",result);
    }finally{lock.releaseLock();}
    // Audit is append-only but is not part of the critical row-write section.
    if(mod==="rolePermissions")clearRolePermissionCache_(session.societyCode);
    bumpDashboardCacheVersion_(session.societyCode);
    auditEvent_(session,"CREATE",cfg.sheet,recordId,"Created through server API","",data);
    return json_({status:"success",data:result});
  } finally {
    exitRequestContext_();
  }
}
function updateRecord_(session,body){
  enterRequestContext_();
  try {
    const viewSession=resolveViewSession_(session,body);
    const mod=String(body.module||""),cfg=requireModuleWrite_(session,mod,"update",body);if(mod==="activityRequests"&&body.viewAsResident){if(!["Committee","Accountant"].includes(session.role)||!session.propertyId)throw new Error("Resident preview request update requires your linked property.");requirePermission_(session,"Activity Requests","Can_Edit","Resident");}const id=requireOperationId_(body);const lock=LockService.getScriptLock();lock.waitLock(15000);
    try{const {ss,sh}=societySheet_(session,cfg.sheet);const ledger=operationLedger_(ss);const prior=findOperation_(ledger,id);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
      if(prior)throw new Error("A previous update is incomplete; reconcile it before retrying.");
      const recordId=cleanText_(body.recordId,100),found=rowById_(sh,cfg.id,recordId);if(!found)throw new Error("Record not found.");const current=objectFromRow_(found.headers,found.values);if(cfg.resident){if(body.viewAsResident)assertPropertyAccess_(Object.assign({},session,{role:"Resident"}),current.PropertyID);else assertPropertyAccess_(viewSession,current.PropertyID);if((viewSession.role==="Resident"||body.viewAsResident)&&String(current.Requested_By)!==String(session.userId))throw new Error("You may update only your own activity request.");}
      const isResidentOwnershipEdit=mod==="ownershipHistory"&&(viewSession.role==="Resident"||Boolean(body&&body.viewAsResident));
      if(isResidentOwnershipEdit){const resSession=body&&body.viewAsResident?residentViewSession_(session,true):viewSession;validateResidentOwnershipMapping_(resSession,ss);const norm=v=>String(v==null?"":v).trim().toUpperCase();if(norm(recordId)!==norm(resSession.ownershipId)||norm(current.PropertyID)!==norm(resSession.propertyId)||!["CURRENT","ACTIVE"].includes(norm(current.Ownership_Status)))throw new Error("You may edit Ownership Title & Municipal Records only for your own active ownership record.");}
      const changes=safeRecord_(body.record,found.headers);if(mod==="activityRequests"&&Object.prototype.hasOwnProperty.call(changes,"Request_Status")&&!body.viewAsResident)requirePermission_(viewSession,"Activity Requests","Can_Approve",viewSession.role);if(mod==="rolePermissions"){delete changes.Role;delete changes.Module_Name;validateRolePermissionRecord_(Object.assign({},current,changes),sh,recordId);if(String(current.Role)==="Admin"&&String(current.Module_Name)==="Role Permission Management"&&changes.Can_View===false)throw new Error("Admin permission-management access cannot be disabled here.");}if(mod==="bankAccounts")delete changes.Opening_Balance;if(mod==="ownershipHistory"&&!isResidentOwnershipEdit&&(Object.prototype.hasOwnProperty.call(body.record||{},"Ownership_Status")||Object.prototype.hasOwnProperty.call(body.record||{},"Ownership_End_Date")))throw new Error("Use End Ownership to close an ownership period; ownership history status/date cannot be edited directly.");
      if(isResidentOwnershipEdit){const allowedOwnFields=["Ownership_Type","Deed_No","Municipality_Assessee_No","Municipality_Holding_No","Khatian","JL_No","Remarks"];Object.keys(changes).forEach(k=>{if(allowedOwnFields.indexOf(k)<0)delete changes[k];});if(Object.prototype.hasOwnProperty.call(changes,"Ownership_Type")){const oType=cleanText_(changes.Ownership_Type,40);if(oType&&["Sole","Joint","Inherited","Purchased"].indexOf(oType)<0)throw new Error("Invalid Ownership Type.");changes.Ownership_Type=oType;}["Deed_No","Municipality_Assessee_No","Municipality_Holding_No","Khatian","JL_No"].forEach(k=>{if(Object.prototype.hasOwnProperty.call(changes,k))changes[k]=cleanText_(changes[k],100);});if(Object.prototype.hasOwnProperty.call(changes,"Remarks"))changes.Remarks=cleanText_(changes.Remarks,300);if(!Object.keys(changes).length)throw new Error("No valid Ownership Title or Municipal Record fields were provided.");}
      validateMasterRecord_(session,mod,Object.assign({},current,changes),recordId);if(cfg.resident&&(viewSession.role==="Resident"||body.viewAsResident)){const allowed=["Subject","Description","Priority","Attachment"];Object.keys(changes).forEach(k=>{if(allowed.indexOf(k)<0)delete changes[k];});}
      changes.Updated_At=new Date();writeOperation_(ledger,id,"updateRecord",recordId,"STARTED",{});updateByHeaders_(sh,found.row,changes,[cfg.id,"Created_By","Created_At"]);auditEvent_(session,"UPDATE",cfg.sheet,recordId,"Record updated through server API",current,changes);if(mod==="rolePermissions")clearRolePermissionCache_(session.societyCode);bumpDashboardCacheVersion_(session.societyCode);
      const result={recordId,record:Object.assign({},current,changes)};writeOperation_(ledger,id,"updateRecord",recordId,"DONE",result);return json_({status:"success",data:result});
    }finally{lock.releaseLock();}
  } finally {
    exitRequestContext_();
  }
}
function cancelRecord_(session,body){
  enterRequestContext_();
  try {
    const viewSession=resolveViewSession_(session,body);
    const mod=String(body.module||""),cfg=requireModuleWrite_(session,mod,"cancel",body);if(viewSession.role==="Resident")throw new Error("Permission denied.");const id=requireOperationId_(body),recordId=cleanText_(body.recordId,100),reason=cleanText_(body.reason,300);if(!reason)throw new Error("Cancellation reason is required.");
    const lock=LockService.getScriptLock();lock.waitLock(15000);try{const {ss,sh}=societySheet_(session,cfg.sheet),ledger=operationLedger_(ss),prior=findOperation_(ledger,id);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true});if(prior)throw new Error("A previous cancellation is incomplete; reconcile it before retrying.");const found=rowById_(sh,cfg.id,recordId);if(!found)throw new Error("Record not found.");if(mod==="owners"){ensureHeaders_(sh,["Owner_Status"]);found.headers=headerMap_(sh);}const h=found.headers;
      const cancelMap={properties:["Property_Status","Inactive"],owners:["Owner_Status","Inactive"],ownershipHistory:["Ownership_Status","Previous"],rates:["Status","Inactive"],bankAccounts:["Status","Inactive"],expenseCategories:["Status","Inactive"],notices:["Notice_Status","Archived"],gallery:["Status","Archived"],tenants:["Status","Vacated"],activityRequests:["Request_Status","Cancelled"]};const target=cancelMap[mod];const statusKey=target&&h.indexOf(target[0])>=0?target[0]:["Invoice_Status","Expense_Status","Request_Status","Notice_Status","Status"].find(k=>h.indexOf(k)>=0);if(!statusKey)throw new Error("This record type does not support soft cancellation.");
      const current=objectFromRow_(found.headers,found.values);
      if(mod==="owners"&&cachedMasterSheetObjects_(ss,session.societyCode,"Ownership History",false).some(x=>String(x.OwnerID)===recordId&&String(x.Ownership_Status)==="Current"))throw new Error("An owner with current ownership cannot be archived. End the ownership period first.");
      if(mod==="ownershipHistory"&&String(current.Ownership_Status)!=="Current")throw new Error("Only a current ownership record can be ended.");
      writeOperation_(ledger,id,"cancelRecord",recordId,"STARTED",{});const patch={};patch[statusKey]=target?target[1]:"Cancelled";
      if(mod==="ownershipHistory")patch.Ownership_End_Date=new Date();if(h.includes("Cancellation_Reason"))patch.Cancellation_Reason=reason;if(h.includes("Cancelled_By"))patch.Cancelled_By=session.userId;if(h.includes("Cancelled_At"))patch.Cancelled_At=new Date();updateByHeaders_(sh,found.row,patch,[cfg.id,"Created_By","Created_At"]);auditEvent_(session,"CANCEL",cfg.sheet,recordId,reason,objectFromRow_(found.headers,found.values),patch);writeOperation_(ledger,id,"cancelRecord",recordId,"DONE",{recordId});bumpDashboardCacheVersion_(session.societyCode);return json_({status:"success",data:{recordId}});}finally{lock.releaseLock();}
  } finally {
    exitRequestContext_();
  }
}
const INVOICE_PURPOSE_CODE_MAP_={
  "Maintenance":"MNT",
  "Electricity":"ELE",
  "Festival Fund":"FST",
  "Water Charges":"WTR",
  "Other Charges":"OTH"
};
function isElectricityPurpose_(purpose){
  return /electric/i.test(String(purpose||"").trim());
}
function resolveInvoicePurposeCode_(purpose){
  const raw=String(purpose==null?"":purpose).trim();
  const normalized=raw.toLowerCase().replace(/\s+/g," ");
  if(!normalized)return INVOICE_PURPOSE_CODE_MAP_["Other Charges"]||"OTH";
  const keys=Object.keys(INVOICE_PURPOSE_CODE_MAP_);
  for(let i=0;i<keys.length;i++){
    if(keys[i].toLowerCase().replace(/\s+/g," ")===normalized){
      return String(INVOICE_PURPOSE_CODE_MAP_[keys[i]]||"OTH").trim().toUpperCase();
    }
  }
  if(normalized.indexOf("electric")>=0)return INVOICE_PURPOSE_CODE_MAP_["Electricity"]||"ELE";
  if(normalized.indexOf("maint")>=0)return INVOICE_PURPOSE_CODE_MAP_["Maintenance"]||"MNT";
  if(normalized.indexOf("festival")>=0||normalized.indexOf("puja")>=0)return INVOICE_PURPOSE_CODE_MAP_["Festival Fund"]||"FST";
  if(normalized.indexOf("water")>=0)return INVOICE_PURPOSE_CODE_MAP_["Water Charges"]||"WTR";
  return INVOICE_PURPOSE_CODE_MAP_["Other Charges"]||"OTH";
}
function invoiceBillingDateFyCode_(billingDate){
  const key=fundDateKey_(billingDate);
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if(!m)throw new Error("Valid Billing Date is required to determine Financial Year.");
  const year=Number(m[1]),month=Number(m[2]);
  if(!isFinite(year)||!isFinite(month)||month<1||month>12)throw new Error("Valid Billing Date is required to determine Financial Year.");
  const fyStart=month>=4?year:year-1;
  const fyEnd=fyStart+1;
  return String(((fyStart%100)+100)%100).padStart(2,"0")+"-"+String(((fyEnd%100)+100)%100).padStart(2,"0");
}
function nextFormattedInvoiceSeed_(existingInvoices, societyCode, purposeCode, fyCode){
  const soc=String(societyCode||"").trim().toUpperCase();
  if(!soc)throw new Error("Society Code is required to generate Invoice Number.");
  const prefix=soc+"/"+String(purposeCode||"OTH").trim().toUpperCase()+"/"+String(fyCode||"").trim()+"/";
  let max=0;
  (existingInvoices||[]).forEach(inv=>{
    const v=String((inv&&(inv.Invoice_Number||inv.Invoice_No))||"").trim().toUpperCase();
    if(v.indexOf(prefix)===0){
      const suffix=v.slice(prefix.length).trim();
      if(/^\d+$/.test(suffix)){
        const n=parseInt(suffix,10);
        if(Number.isFinite(n))max=Math.max(max,n);
      }
    }
  });
  return max;
}
function nextInvoiceSeed_(sh, year){
  const headers=headerMap_(sh),col=headers.indexOf("Invoice_Number"),prefix="INV-"+year+"-";
  let max=0;
  if(col>=0&&sh.getLastRow()>1){
    const vals=sh.getRange(2,col+1,sh.getLastRow()-1,1).getDisplayValues();
    vals.forEach(r=>{
      const v=String(r[0]||"").trim();
      if(v.indexOf(prefix)===0){
        const n=parseInt(v.slice(prefix.length),10);
        if(Number.isFinite(n))max=Math.max(max,n);
      }
    });
  }
  return Math.max(max, Math.max(0, sh.getLastRow()-1));
}
function findLatestElectricityReading_(invoiceRows, propertyId, ownershipId){
  const norm=v=>String(v==null?"":v).trim().toUpperCase();
  const propKey=norm(propertyId),ownKey=norm(ownershipId);
  if(!propKey||!ownKey)return null;
  const candidates=(invoiceRows||[]).filter(x=>{
    if(String(x.Invoice_Status||"").trim().toLowerCase()==="cancelled")return false;
    if(!isElectricityPurpose_(x.Purpose))return false;
    if(norm(rowField_(x,["PropertyID","Property_ID","Property ID"]))!==propKey)return false;
    if(norm(rowField_(x,["Ownership_ID","OwnershipID","Ownership ID"]))!==ownKey)return false;
    const raw=rowField_(x,["Electricity_Meter_Reading","Electricity Meter Reading"]);
    return raw!==""&&raw!==null&&raw!==undefined&&isFinite(Number(raw));
  });
  if(!candidates.length)return null;
  candidates.sort((a,b)=>{
    const ad=fundDateKey_(rowField_(a,["Electricity_Meter_Reading_Date","Electricity Meter Reading Date"]))||"";
    const bd=fundDateKey_(rowField_(b,["Electricity_Meter_Reading_Date","Electricity Meter Reading Date"]))||"";
    if(ad!==bd)return bd.localeCompare(ad);
    const apt=fundDateKey_(a.Bill_Period_To)||"";
    const bpt=fundDateKey_(b.Bill_Period_To)||"";
    if(apt!==bpt)return bpt.localeCompare(apt);
    const abd=fundDateKey_(a.Billing_Date)||"";
    const bbd=fundDateKey_(b.Billing_Date)||"";
    if(abd!==bbd)return bbd.localeCompare(abd);
    return String(b.Created_At||"").localeCompare(String(a.Created_At||""));
  });
  const latest=candidates[0];
  return {
    propertyId:String(rowField_(latest,["PropertyID","Property_ID","Property ID"])||"").trim(),
    ownershipId:String(rowField_(latest,["Ownership_ID","OwnershipID","Ownership ID"])||"").trim(),
    reading:Math.round(Number(rowField_(latest,["Electricity_Meter_Reading","Electricity Meter Reading"]))*100)/100,
    readingDate:fundDateKey_(rowField_(latest,["Electricity_Meter_Reading_Date","Electricity Meter Reading Date"]))||fundDateKey_(latest.Bill_Period_To)||"",
    invoiceNumber:String(latest.Invoice_Number||latest.InvoiceID||"").trim(),
    billPeriodTo:fundDateKey_(latest.Bill_Period_To)||""
  };
}
function getElectricityPreviousReadings_(session,body){
  const viewSession=resolveViewSession_(session,body||{});
  requireRole_(viewSession,FINANCE_ROLES.invoice);
  requirePermission_(viewSession,"Maintenance & Invoices","Can_View",viewSession.role);
  const {sh}=societySheet_(session,"Invoice_Register");
  const invoiceRows=sheetObjects_(sh);
  const norm=v=>String(v==null?"":v).trim().toUpperCase();
  const seen={};
  invoiceRows.forEach(inv=>{
    const prop=String(rowField_(inv,["PropertyID","Property_ID","Property ID"])||"").trim();
    const own=String(rowField_(inv,["Ownership_ID","OwnershipID","Ownership ID"])||"").trim();
    if(!prop||!own)return;
    const key=norm(prop)+"|"+norm(own);
    if(seen[key])return;
    const latest=findLatestElectricityReading_(invoiceRows,prop,own);
    if(latest)seen[key]=latest;
  });
  return json_({status:"success",data:seen});
}
function normalizeAreaBasis_(areaBasis){
  const raw=String(areaBasis==null?"":areaBasis).trim();
  if(!raw)return "None";
  const key=raw.toLowerCase().replace(/[ _-]+/g," ").replace(/\./g,"").trim();
  const map={
    "carpet":"Carpet_Area",
    "carpet area":"Carpet_Area",
    "cover":"Carpet_Area",
    "cover area":"Carpet_Area",
    "allocated common":"Allocated_Common_Area",
    "allocated common area":"Allocated_Common_Area",
    "common":"Allocated_Common_Area",
    "common area":"Allocated_Common_Area",
    "corridor":"Allocated_Common_Area",
    "corridor area":"Allocated_Common_Area",
    "coridoor":"Allocated_Common_Area",
    "coridoor area":"Allocated_Common_Area",
    "structural":"Structural_Area",
    "structural area":"Structural_Area",
    "super builtup":"Structural_Area",
    "super builtup area":"Structural_Area",
    "super buildup":"Structural_Area",
    "super buildup area":"Structural_Area",
    "built up":"Structural_Area",
    "built up area":"Structural_Area",
    "super built up":"Super_Built-up_Area",
    "super built up area":"Super_Built-up_Area",
    "super built-up":"Super_Built-up_Area",
    "super built-up area":"Super_Built-up_Area",
    "total area":"Super_Built-up_Area",
    "total":"Super_Built-up_Area",
    "none":"None",
    "not applicable":"None",
    "n/a":"None",
    "na":"None"
  };
  if(map[key])return map[key];
  if(/super[\s_-]+built[\s_-]+up/i.test(raw))return "Super_Built-up_Area";
  if(/carpet|cover/i.test(raw))return "Carpet_Area";
  if(/structural|super[\s_-]*builtup|super[\s_-]*buildup/i.test(raw))return "Structural_Area";
  if(/allocated[\s_-]*common|common[\s_-]*area|corridor|coridoor/i.test(raw))return "Allocated_Common_Area";
  return "None";
}
function propertyAreaAliases_(canonicalBasis, rawBasis){
  const extra=[];
  if(rawBasis&&String(rawBasis).trim())extra.push(String(rawBasis).trim());
  if(canonicalBasis==="Super_Built-up_Area")return extra.concat(["Super_Built_up_Area","Super_Built-up_Area","Super_Built-up","Super Built-up","Super_Built_up","Super Built up","Super Built-up Area","Super Built up Area","Total_Area","Total Area"]);
  if(canonicalBasis==="Structural_Area")return extra.concat(["Structural_Area","Structural Area","Structural","Super_Builtup_Area","Super_Buildup_Area","Built_up_Area","Built-up_Area"]);
  if(canonicalBasis==="Carpet_Area")return extra.concat(["Carpet_Area","Carpet Area","Carpet","Cover_Area","Cover Area","Cover"]);
  if(canonicalBasis==="Allocated_Common_Area")return extra.concat(["Allocated_Common_Area","Allocated Common Area","Allocated_Common","Allocated Common","Common_Area","Common Area","Corridor_Area","Corridor Area","Coridoor_Area"]);
  return extra;
}
function normalizeCalculationMethod_(method, canonicalBasis){
  const raw=String(method==null?"":method).trim();
  const lower=raw.toLowerCase().replace(/\s+/g," ");
  if(lower){
    if(/(^|[^a-z])(area|sq\.?\s*ft|sqft|per\s*sq)([^a-z]|$)/i.test(lower))return "Area × Rate";
    if(/(^|[^a-z])(qty|quantity|meter|units?)([^a-z]|$)/i.test(lower)&&!/fixed/i.test(lower))return "Quantity × Rate";
    if(/fixed|flat|lump/i.test(lower))return "Fixed Amount";
  }
  if(canonicalBasis&&canonicalBasis!=="None")return "Area × Rate";
  return raw==="Quantity × Rate"||raw==="Fixed Amount"?raw:"Fixed Amount";
}
function parseAreaNumber_(val){
  if(typeof val==="number")return isFinite(val)?val:0;
  if(val===null||val===undefined||val==="")return 0;
  const cleaned=String(val).replace(/,/g,"").replace(/\s*sq\.?\s*ft\.?$/i,"").trim();
  if(!cleaned)return 0;
  const n=Number(cleaned);
  return isFinite(n)?n:0;
}
function processSingleInvoiceItem_(ctx, session, item, resolveInvoiceNo){
  const norm=v=>String(v==null?"":v).trim().toUpperCase();
  const propertyId=cleanText_(item.propertyId,80),rateId=cleanText_(item.rateId,80);
  if(!propertyId||!rateId){const err=new Error("Property and Rate are required.");err.isDuplicate=false;throw err;}
  const prop=ctx.props.find(x=>norm(x.PropertyID)===norm(propertyId)&&String(x.Property_Status||"Active").trim().toLowerCase()==="active");
  if(!prop)throw new Error("Active property not found.");
  const from=String(item.billPeriodFrom||"").slice(0,10),to=String(item.billPeriodTo||"").slice(0,10),dueDate=String(item.dueDate||"").slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||dueDate<from){
    throw new Error("Invalid billing period or due date.");
  }
  const billingDateRaw=String(item.billingDate||"").trim();
  const billingDate=billingDateRaw?(fundDateKey_(billingDateRaw)||null):fundTodayKey_();
  if(!billingDate||!/^\d{4}-\d{2}-\d{2}$/.test(billingDate))throw new Error("Invalid billing date format.");
  const billingDateVal=billingDate;
  const candidates=ctx.ownerships.filter(x=>norm(x.PropertyID)===norm(propertyId)&&(!x.Ownership_Start_Date||String(x.Ownership_Start_Date).slice(0,10)<=from)&&(!x.Ownership_End_Date||String(x.Ownership_End_Date).slice(0,10)>=to));
  if(candidates.length!==1)throw new Error(candidates.length?"Billing period overlaps multiple/joint ownership rows. Split the period or resolve ownership mapping before invoicing.":"No single ownership record covers the full billing period. Split the billing period at the ownership transfer date.");
  const own=candidates[0];
  const owner=ctx.owners.find(x=>norm(x.OwnerID)===norm(own.OwnerID));
  if(owner&&owner.Owner_Status&&String(owner.Owner_Status).trim().toLowerCase()!=="active")throw new Error("Linked owner account is inactive.");
  const rate=ctx.rates.find(x=>norm(x.RateID)===norm(rateId)&&String(x.Status||x.Rate_Status||"").trim().toLowerCase()==="active");
  if(!rate)throw new Error("Active rate not found.");
  if(String(rate.Applicable_To||"All Properties")!=="All Properties"&&String(rate.Applicable_To)!=="All"&&norm(rate.Applicable_To)!==norm(propertyId)){
    if(!ctx.mappings.some(m=>norm(m.RateID)===norm(rateId)&&norm(m.PropertyID)===norm(propertyId)&&String(m.Status||"Active").trim().toLowerCase()==="active"&&(!m.Effective_From||String(m.Effective_From).slice(0,10)<=from)&&(!m.Effective_To||String(m.Effective_To).slice(0,10)>=from))){
      throw new Error("This rate is not mapped to the selected property for the billing period.");
    }
  }
  const rateEffFrom=String(rate.Effective_From||"").slice(0,10),rateEffTo=String(rate.Effective_To||"").slice(0,10);
  if((rateEffFrom&&rateEffFrom>from)||(rateEffTo&&rateEffTo<from))throw new Error("Rate is not effective for the billing period.");
  const purposeStr=String(rate.Purpose||"Maintenance").trim();
  const dup=ctx.existingInvoices.some(x=>norm(x.PropertyID)===norm(propertyId)&&norm(x.Ownership_ID)===norm(own.Ownership_ID)&&String(x.Bill_Period_From||"").slice(0,10)===from&&String(x.Bill_Period_To||"").slice(0,10)===to&&String(x.Invoice_Status||"").trim().toLowerCase()!=="cancelled"&&(norm(x.RateID)===norm(rateId)||String(x.Purpose||"").trim().toLowerCase()===purposeStr.toLowerCase()));
  if(dup){const err=new Error("An invoice already exists for this property, ownership, purpose and billing period.");err.isDuplicate=true;throw err;}

  const isElectric=isElectricityPurpose_(purposeStr);
  const rawBasis=String(rate.Area_Basis||"None").trim();
  const basis=normalizeAreaBasis_(rawBasis);
  const areaAliases=propertyAreaAliases_(basis, rawBasis);
  let area=parseAreaNumber_(rowField_(prop,areaAliases));
  let quantity=Number(item.quantity!=null?item.quantity:1);
  const unitRate=Number(rate.Rate_Per_SqFt_Unit||rate.Rate_Sq_Ft_Unit||rate.Rate_Per_SqFt||rate.Rate_Per_Unit||rate.Rate||0);
  let method=normalizeCalculationMethod_(rate.Calculation_Method, basis);
  if(!isFinite(unitRate)||unitRate<=0)throw new Error("Rate must be a positive valid number.");
  let charge=0;
  let meterReadingVal="";
  let meterReadingDateVal="";
  let defaultDesc=purposeStr+" for Flat "+String(prop.Flat_No||"")+" ("+from+" to "+to+")";
  let resetRemark="";

  if(isElectric){
    const rawCurr=item.electricityMeterReading;
    const rawReadDate=String(item.electricityMeterReadingDate||"").slice(0,10);
    if(rawCurr===""||rawCurr===null||rawCurr===undefined||!isFinite(Number(rawCurr))||Number(rawCurr)<0){
      throw new Error("Valid non-negative Current Electricity Meter Reading is required.");
    }
    if(!/^\d{4}-\d{2}-\d{2}$/.test(rawReadDate)){
      throw new Error("Valid Electricity Meter Reading Date (YYYY-MM-DD) is required.");
    }
    const currReading=Math.round(Number(rawCurr)*100)/100;
    const prevRecord=findLatestElectricityReading_(ctx.existingInvoices,propertyId,own.Ownership_ID);
    const meterResetApproved=Boolean(item.meterResetApproved);
    const meterResetReason=cleanText_(item.meterResetReason,200);
    if(meterResetApproved){
      if(session.role!=="Admin")throw new Error("Only Admin can approve meter reset or reading correction.");
      if(!meterResetReason)throw new Error("Meter Reset / Correction reason is required.");
      resetRemark="Meter Reset/Correction: "+meterResetReason;
    }
    let prevReading;
    if(prevRecord&&!meterResetApproved){
      prevReading=prevRecord.reading;
    }else{
      const rawPrev=item.previousMeterReading;
      if(rawPrev===""||rawPrev===null||rawPrev===undefined||!isFinite(Number(rawPrev))||Number(rawPrev)<0){
        throw new Error("Opening / previous meter reading is required when no previous Electricity invoice exists for this ownership.");
      }
      prevReading=Math.round(Number(rawPrev)*100)/100;
    }
    if(prevRecord&&prevRecord.readingDate&&!meterResetApproved&&rawReadDate<prevRecord.readingDate){
      throw new Error("Meter Reading Date cannot be earlier than the previous Electricity invoice reading date ("+prevRecord.readingDate+").");
    }
    if(!meterResetApproved&&currReading<prevReading){
      throw new Error("Current meter reading ("+currReading+") cannot be lower than previous reading ("+prevReading+") unless Admin enables Meter Reset.");
    }
    const units=(meterResetApproved&&currReading<prevReading)?currReading:Math.round((currReading-prevReading)*100)/100;
    quantity=units;
    area=units;
    method="Quantity × Rate";
    charge=Math.round(units*unitRate*100)/100;
    meterReadingVal=currReading;
    meterReadingDateVal=rawReadDate;
    defaultDesc="Electricity (Prev: "+prevReading+", Curr: "+currReading+", Units: "+units+" @ ₹"+unitRate+"/Unit) for Flat "+String(prop.Flat_No||"")+" ("+from+" to "+to+")";
  }else{
    if(!isFinite(quantity)||quantity<=0)throw new Error("Quantity must be a positive valid number.");
    if(method==="Area × Rate"&&(!isFinite(area)||area<=0))throw new Error("The selected property does not have the required chargeable area.");
    if(method==="Area × Rate")charge=area*unitRate;
    else if(method==="Quantity × Rate")charge=quantity*unitRate;
    else charge=unitRate;
  }

  const late=Number(item.lateFee||0),originalDiscount=Number(item.discount||0),adjust=Number(item.adjustment||0);
  if(![late,originalDiscount,adjust].every(isFinite)||late<0||originalDiscount<0)throw new Error("Late fee and discount must be valid non-negative amounts.");
  charge=Math.round(charge*100)/100;
  const rawNet=Math.round((charge+late-originalDiscount+adjust)*100)/100;
  if(rawNet<0)throw new Error("Net invoice amount cannot be negative.");

  const rawPaise=Math.round(rawNet*100);
  const wholeRs=Math.floor(rawPaise/100);
  const net=(rawPaise%100)>=50?wholeRs+1:wholeRs;
  const roundOffAdj=Math.round((rawNet-net)*100)/100;
  const finalDiscount=Math.round((originalDiscount+roundOffAdj)*100)/100;

  const invoiceNo=typeof resolveInvoiceNo==="function"?resolveInvoiceNo(purposeStr, billingDateVal):String(resolveInvoiceNo||"");
  if(!invoiceNo)throw new Error("Unable to resolve Invoice Number.");

  const invoiceId="INV-ID-"+randomHex_(8).toUpperCase();
  const customDesc=cleanText_(item.invoiceDescription,300);
  const userRemarks=cleanText_(item.remarks,300);
  const combinedRemarks=[userRemarks,resetRemark].filter(Boolean).join(" | ");
  const record={
    InvoiceID:invoiceId,
    Invoice_Number:invoiceNo,
    Billing_Date:billingDateVal,
    Bill_Period_From:from,
    Bill_Period_To:to,
    Due_Date:dueDate,
    Ownership_ID:own.Ownership_ID,
    PropertyID:prop.PropertyID,
    OwnerID:own.OwnerID,
    Purpose:purposeStr,
    Flat_Number:prop.Flat_No,
    Owner_Name:owner?owner.Owner_Name:"",
    RateID:rate.RateID,
    Rate_Per_SqFt_Unit:unitRate,
    Area_Basis:basis,
    Area_SqFt:area,
    Quantity:quantity,
    Charge_Amount:charge,
    Late_Fee:Math.round(late*100)/100,
    Discount_Amount:finalDiscount,
    Adjustment_Amount:Math.round(adjust*100)/100,
    Net_Charge_Amount:net,
    Paid_Amount:0,
    Outstanding_Amount:net,
    Calculation_Method:method,
    Unit_Of_Measure:isElectric?"Unit":((method==="Area × Rate"||method==="Area x Rate")?"Sq.Ft.":"Unit"),
    Invoice_Description:customDesc||defaultDesc,
    File_Reference:"",
    Invoice_Status:"Unpaid",
    Created_By:session.userId,
    Created_At:new Date(),
    Approved_By:session.userId,
    Approved_At:new Date(),
    Cancelled_At:"",
    Cancelled_By:"",
    Cancellation_Reason:"",
    Rate_Effective_Date:rate.Effective_From,
    Remarks:combinedRemarks,
    Electricity_Meter_Reading:meterReadingVal,
    Electricity_Meter_Reading_Date:meterReadingDateVal
  };
  return {record,net,rawNet,roundOffAdjustment:roundOffAdj,originalDiscount:Math.round(originalDiscount*100)/100,finalDiscount,prop,own,rate};
}
function parseAdvanceSortTimeMs_(val) {
  const dk = fundDateKey_(val);
  if (dk && /^\d{4}-\d{2}-\d{2}$/.test(dk)) {
    const p = dk.split("-").map(Number);
    return Date.UTC(p[0], p[1] - 1, p[2]);
  }
  const dt = new Date(val);
  return isNaN(dt.getTime()) ? Number.MAX_SAFE_INTEGER : dt.getTime();
}

function isLegacyReconciledAllocationRow_(row) {
  const st = String(rowField_(row, ["Allocation_Status", "Status"]) || "").trim().toUpperCase();
  if (["CANCELLED", "CANCELED", "REJECTED", "VOID", "REVERSED"].includes(st)) return true;
  return String(rowField_(row, ["Remarks"]) || "").indexOf("[RECONCILED_LEGACY_ADVANCE]") >= 0;
}

function prepareAdvanceReceiptsPool_(ss, session) {
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const recSheet = societySheet_(session, "Fund Inflow Register").sh;
  const billSheet = societySheet_(session, "Bill Wise Details").sh;
  const recRaw = rawSheetValues_(recSheet);
  const recHeaders = recRaw.length ? recRaw[0].map(h => String(h).trim()) : headerMap_(recSheet);
  const recRows = sheetObjects_(recSheet);
  const billRows = sheetObjects_(billSheet);

  const validAllocatedByTxn = {};
  const existingAllocPairs = {};
  billRows.forEach(b => {
    if (isExcludedAllocationRow_(b)) return;
    const txnKey = norm(rowField_(b, ["Transaction_ID", "TransactionID", "Txn_ID"]));
    const invKey = norm(rowField_(b, ["InvoiceID", "Invoice_ID"]));
    if (txnKey && invKey) existingAllocPairs[txnKey + "|" + invKey] = true;
    const amt = Math.max(0, fundMoney_(b.Allocated_Amount !== undefined && b.Allocated_Amount !== "" ? b.Allocated_Amount : (b.Allocation_Amount !== undefined && b.Allocation_Amount !== "" ? b.Allocation_Amount : b.Allocated_Amt)));
    if (txnKey && amt > 0) {
      validAllocatedByTxn[txnKey] = fundMoney_((validAllocatedByTxn[txnKey] || 0) + amt);
    }
  });

  const pool = [];
  recRows.forEach(r => {
    const status = String(rowField_(r, ["Receipt_Status", "Status"]) || "").trim().toLowerCase();
    if (status !== "confirmed") return;
    const txnId = String(rowField_(r, ["Transaction_ID", "TransactionID", "Txn_ID"]) || "").trim();
    const txnKey = norm(txnId);
    const propKey = norm(rowField_(r, ["PropertyID", "Property_ID", "Property ID"]));
    const ownKey = norm(rowField_(r, ["Ownership_ID", "OwnershipID", "Ownership ID"]));
    if (!txnId || !propKey || !ownKey) return;

    const receivedAmt = Math.max(0, fundMoney_(rowField_(r, ["Received_Amount", "Amount_Received", "Receipt_Amount"])));
    const validAllocated = Math.max(0, fundMoney_(validAllocatedByTxn[txnKey] || 0));
    const formulaAvailable = Math.max(0, fundMoney_(receivedAmt - validAllocated));

    const rawUnalloc = rowField_(r, ["Unallocated_Amount", "Unallocated_Amt", "Advance_Balance"]);
    const hasPersisted = rawUnalloc !== "" && rawUnalloc !== null && rawUnalloc !== undefined;
    const persisted = hasPersisted ? Math.max(0, fundMoney_(rawUnalloc)) : null;
    const available = persisted !== null ? Math.min(persisted, formulaAvailable) : formulaAvailable;
    if (available <= 0.005) return;

    const rowIdx = Number(r.__row || 0);
    pool.push({
      receipt: r,
      txnId,
      txnKey,
      receiptNo: String(rowField_(r, ["Receipt_Number", "Receipt_No", "ReceiptNo"]) || "").trim(),
      propKey,
      ownKey,
      availableAdvance: available,
      originalUnallocated: persisted !== null ? persisted : available,
      rowIdx,
      dirty: false,
      sortTime: parseAdvanceSortTimeMs_(r.Date_Of_Received || r.Created_At),
      createdTime: parseAdvanceSortTimeMs_(r.Created_At),
    });
  });

  pool.sort((a, b) => {
    if (a.sortTime !== b.sortTime) return a.sortTime - b.sortTime;
    if (a.createdTime !== b.createdTime) return a.createdTime - b.createdTime;
    const ra = String(a.receiptNo || a.txnId);
    const rb = String(b.receiptNo || b.txnId);
    const cmp = ra.localeCompare(rb, undefined, { numeric: true, sensitivity: "base" });
    if (cmp !== 0) return cmp;
    return a.rowIdx - b.rowIdx;
  });

  return { recSheet, recHeaders, recRaw, billSheet, pool, existingAllocPairs };
}

function planFifoAdvanceForInvoice_(advCtx, record, own, session, now) {
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const invPropKey = norm(record.PropertyID);
  const invOwnKey = norm(own && own.Ownership_ID ? own.Ownership_ID : record.Ownership_ID);
  const invIdKey = norm(record.InvoiceID);
  const net = Math.max(0, fundMoney_(record.Net_Charge_Amount));
  if (!invPropKey || !invOwnKey || net <= 0 || !advCtx || !Array.isArray(advCtx.pool)) {
    return { adjustedAmount: 0, outstandingAmount: net, allocations: [], journalJobs: [], usages: [] };
  }

  let remainingDue = net;
  let totalAdjusted = 0;
  const allocations = [];
  const journalJobs = [];
  const usages = [];

  for (let i = 0; i < advCtx.pool.length; i++) {
    if (remainingDue <= 0.005) break;
    const item = advCtx.pool[i];
    if (item.availableAdvance <= 0.005) continue;
    if (item.propKey !== invPropKey || item.ownKey !== invOwnKey) continue;
    const pairKey = item.txnKey + "|" + invIdKey;
    if (advCtx.existingAllocPairs[pairKey]) continue;

    const useAmt = fundMoney_(Math.min(item.availableAdvance, remainingDue));
    if (useAmt <= 0) continue;

    const prevPaid = totalAdjusted;
    const before = remainingDue;
    const after = Math.max(0, fundMoney_(remainingDue - useAmt));
    const afterRecAdvance = Math.max(0, fundMoney_(item.availableAdvance - useAmt));

    item.availableAdvance = afterRecAdvance;
    item.dirty = true;
    advCtx.existingAllocPairs[pairKey] = true;

    const recLabel = item.receiptNo || item.txnId;
    allocations.push({
      Allocation_ID: "ALC-" + randomHex_(7),
      Transaction_ID: item.txnId,
      InvoiceID: record.InvoiceID,
      PropertyID: record.PropertyID,
      Ownership_ID: own.Ownership_ID,
      OwnerID: own.OwnerID,
      Invoice_Number: record.Invoice_Number,
      Invoice_Amount: net,
      Previously_Paid: prevPaid,
      Outstanding_Before: before,
      Allocated_Amount: useAmt,
      Outstanding_After: after,
      Allocation_Date: record.Billing_Date || now,
      Remarks: "Auto-adjusted advance from receipt " + recLabel + " during invoice generation",
      Created_By: session.userId,
      Created_At: now
    });

    journalJobs.push({
      sourceType: "ReceiptAllocation",
      sourceId: record.InvoiceID + "|" + item.txnId,
      journalDate: now,
      entries: [
        {
          accountName: "Resident Advances",
          accountType: "Liability",
          debit: useAmt,
          credit: 0,
          propertyId: record.PropertyID,
          ownershipId: own.Ownership_ID,
          invoiceId: record.InvoiceID,
          transactionId: item.txnId,
          narration: "Advance adjustment for invoice " + record.Invoice_Number + " from receipt " + recLabel
        },
        {
          accountName: "Accounts Receivable",
          accountType: "Asset",
          debit: 0,
          credit: useAmt,
          propertyId: record.PropertyID,
          ownershipId: own.Ownership_ID,
          invoiceId: record.InvoiceID,
          transactionId: item.txnId,
          narration: "Advance adjustment for invoice " + record.Invoice_Number + " from receipt " + recLabel
        }
      ]
    });

    usages.push({
      transactionId: item.txnId,
      receiptNumber: recLabel,
      dateOfReceived: item.receipt.Date_Of_Received || item.receipt.Created_At || "",
      usedAmount: useAmt,
      adjustedAmount: useAmt,
      remainingAfter: afterRecAdvance,
      remainingAdvance: afterRecAdvance
    });

    remainingDue = after;
    totalAdjusted = fundMoney_(totalAdjusted + useAmt);
  }

  record.Paid_Amount = totalAdjusted;
  record.Outstanding_Amount = remainingDue;
  record.Invoice_Status = remainingDue <= 0 ? "Paid" : (totalAdjusted > 0 ? "Partially Paid" : "Unpaid");

  return {
    adjustedAmount: totalAdjusted,
    outstandingAmount: remainingDue,
    allocations,
    journalJobs,
    usages
  };
}

function rollbackSheetTail_(sh, prevLastRow) {
  try {
    if (!sh || typeof sh.getLastRow !== "function") return;
    const cur = sh.getLastRow();
    if (cur > prevLastRow && typeof sh.deleteRows === "function") {
      sh.deleteRows(prevLastRow + 1, cur - prevLastRow);
    }
    invalidateExecSheetCache_(sh);
  } catch (e) {}
}

function rollbackAdvanceCommit_(ss, sh, advCtx, modifiedPoolItems, prevRows) {
  if (advCtx && Array.isArray(modifiedPoolItems) && modifiedPoolItems.length) {
    modifiedPoolItems.forEach(item => {
      try {
        if (item.rowIdx > 1) {
          updateRowWithHeaders_(
            advCtx.recSheet,
            advCtx.recHeaders,
            item.rowIdx,
            { Unallocated_Amount: item.originalUnallocated },
            ["Transaction_ID", "Receipt_Number", "Received_Amount"],
            advCtx.recRaw[item.rowIdx - 1]
          );
        }
      } catch (e) {}
    });
  }
  rollbackSheetTail_(sh, prevRows.inv);
  if (advCtx && advCtx.billSheet) rollbackSheetTail_(advCtx.billSheet, prevRows.bill);
  try { rollbackSheetTail_(journalSheet_(ss), prevRows.jrn); } catch (e) {}
  try { rollbackSheetTail_(voucherRegisterSheet_(ss), prevRows.vr); } catch (e) {}
  try { rollbackSheetTail_(journalDetailsSheet_(ss), prevRows.jd); } catch (e) {}
}

function generateInvoice_(session,body){
  enterRequestContext_();
  try {
    const viewSession=resolveViewSession_(session,body||{});
    requireRole_(viewSession,FINANCE_ROLES.invoice);requirePermission_(viewSession,"Maintenance & Invoices","Can_Create",viewSession.role);
    const adjustAdvance=Boolean(body&&body.adjustAdvance);
    if(adjustAdvance)requirePermission_(viewSession,"Bill Wise Details","Can_Edit",viewSession.role);
    const opId=requireOperationId_(body),propertyId=cleanText_(body.propertyId,80),rateId=cleanText_(body.rateId,80);if(!propertyId||!rateId)throw new Error("Property and Rate are required.");
    const societyCode=normalizeSociety_(session.societyCode);
    if(!societyCode)throw new Error("Society Code is missing from active session.");
    const lock=LockService.getScriptLock();lock.waitLock(20000);try{const {ss,sh}=societySheet_(session,"Invoice_Register"),ledger=operationLedger_(ss),prior=findOperation_(ledger,opId);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});if(prior)throw new Error("A previous invoice generation is incomplete; reconcile it before retrying.");
      const ctx={
        props:cachedMasterSheetObjects_(ss,societyCode,"Property Master",false),
        ownerships:cachedMasterSheetObjects_(ss,societyCode,"Ownership History",false),
        owners:cachedMasterSheetObjects_(ss,societyCode,"Owner Master",false),
        rates:cachedMasterSheetObjects_(ss,societyCode,"Rate Master",false),
        mappings:cachedMasterSheetObjects_(ss,societyCode,"Rate Property Mapping",false),
        existingInvoices:sheetObjects_(sh)
      };
      const built=processSingleInvoiceItem_(ctx,session,body,(purposeStr,billingDateStr)=>{
        const purposeCode=resolveInvoicePurposeCode_(purposeStr);
        const fyCode=invoiceBillingDateFyCode_(billingDateStr);
        const nextSeed=nextFormattedInvoiceSeed_(ctx.existingInvoices,societyCode,purposeCode,fyCode)+1;
        return societyCode+"/"+purposeCode+"/"+fyCode+"/"+String(nextSeed).padStart(4,"0");
      });
      const record=built.record,net=built.net,own=built.own,rate=built.rate,invoiceNo=record.Invoice_Number;
      const now=new Date();
      let advCtx=null,advPlan={adjustedAmount:0,outstandingAmount:net,allocations:[],journalJobs:[],usages:[]};
      if(adjustAdvance){
        advCtx=prepareAdvanceReceiptsPool_(ss,session);
        advPlan=planFifoAdvanceForInvoice_(advCtx,record,own,session,now);
      }
      const modifiedReceipts=advCtx?advCtx.pool.filter(x=>x.dirty):[];
      const prevRows={
        inv:sh.getLastRow(),
        bill:advCtx&&advCtx.billSheet?advCtx.billSheet.getLastRow():0,
        jrn:journalSheet_(ss).getLastRow(),
        vr:voucherRegisterSheet_(ss).getLastRow(),
        jd:journalDetailsSheet_(ss).getLastRow()
      };
      writeOperation_(ledger,opId,"generateInvoice",record.InvoiceID,"STARTED",{});
      try{
        appendByHeaders_(sh,record);
        if(advPlan.allocations.length){
          appendBatchByHeaders_(advCtx.billSheet,advPlan.allocations);
        }
        modifiedReceipts.forEach(item=>{
          if(item.rowIdx>1){
            updateRowWithHeaders_(advCtx.recSheet,advCtx.recHeaders,item.rowIdx,{Unallocated_Amount:item.availableAdvance},["Transaction_ID","Receipt_Number","Received_Amount"],advCtx.recRaw[item.rowIdx-1]);
          } else {
            const rf=rowById_(advCtx.recSheet,"Transaction_ID",item.txnId);
            if(rf)updateByHeaders_(advCtx.recSheet,rf.row,{Unallocated_Amount:item.availableAdvance},["Transaction_ID","Receipt_Number","Received_Amount"]);
          }
        });
        const journalJobs=[{
          sourceType:"Invoice",
          sourceId:record.InvoiceID,
          journalDate:now,
          entries:[
            {accountName:"Accounts Receivable",accountType:"Asset",debit:net,credit:0,propertyId:record.PropertyID,ownershipId:own.Ownership_ID,invoiceId:record.InvoiceID,narration:"Invoice "+invoiceNo},
            {accountName:String(rate.Purpose||"Maintenance")+" Income",accountType:"Income",debit:0,credit:net,propertyId:record.PropertyID,ownershipId:own.Ownership_ID,invoiceId:record.InvoiceID,narration:"Invoice "+invoiceNo}
          ]
        }];
        advPlan.journalJobs.forEach(j=>journalJobs.push(j));
        postJournalEntriesBatch_(ss,journalJobs,session);
      }catch(writeErr){
        rollbackAdvanceCommit_(ss,sh,advCtx,modifiedReceipts,prevRows);
        throw writeErr;
      }
      auditEvent_(session,"CREATE","Invoice_Register",record.InvoiceID,"Invoice generated; Net amount="+net+(advPlan.adjustedAmount>0?", Advance adjusted="+advPlan.adjustedAmount+", Outstanding="+advPlan.outstandingAmount:""),"",record);
      const receiptUpdates=modifiedReceipts.map(item=>({
        Transaction_ID:item.txnId,
        Receipt_Number:item.receiptNo,
        Unallocated_Amount:item.availableAdvance,
        Previous_Unallocated_Amount:item.originalUnallocated
      }));
      const enrichedRecord=Object.assign({},record,{Created_By_Name:session.fullName||"",Approved_By_Name:session.fullName||""});
      const resultPayload={
        invoiceId:record.InvoiceID,
        invoiceNo,
        net,
        advanceAdjusted:advPlan.adjustedAmount,
        outstandingAmount:advPlan.outstandingAmount,
        invoice:enrichedRecord,
        allocationRows:advPlan.allocations,
        receiptUpdates,
        advanceUsage:advPlan.usages
      };
      writeOperation_(ledger,opId,"generateInvoice",record.InvoiceID,"DONE",resultPayload);
      if(modifiedReceipts.length)clearFundBalanceCache_(session.societyCode);
      bumpDashboardCacheVersion_(session.societyCode);
      return json_({status:"success",data:resultPayload});
    }finally{lock.releaseLock();}
  } finally {
    exitRequestContext_();
  }
}
function generateInvoicesBatch_(session,body){
  enterRequestContext_();
  try {
    const viewSession=resolveViewSession_(session,body||{});
    requireRole_(viewSession,FINANCE_ROLES.invoice);requirePermission_(viewSession,"Maintenance & Invoices","Can_Create",viewSession.role);
    const opId=requireOperationId_(body);
    const items=Array.isArray(body.items)?body.items:[];
    if(!items.length)throw new Error("Select at least one property to generate invoices.");
    if(items.length>250)throw new Error("Maximum 250 properties can be processed in a single batch.");
    const defaultAdjustAdvance=Boolean(body&&body.adjustAdvance);
    const anyAdjustAdvance=defaultAdjustAdvance||items.some(it=>Boolean(it&&it.adjustAdvance));
    if(anyAdjustAdvance)requirePermission_(viewSession,"Bill Wise Details","Can_Edit",viewSession.role);
    const societyCode=normalizeSociety_(session.societyCode);
    if(!societyCode)throw new Error("Society Code is missing from active session.");
    const lock=LockService.getScriptLock();lock.waitLock(30000);
    try{
      const {ss,sh}=societySheet_(session,"Invoice_Register"),ledger=operationLedger_(ss),prior=findOperation_(ledger,opId);
      if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
      if(prior)throw new Error("A previous batch invoice generation is incomplete; reconcile it before retrying.");
      const ctx={
        props:cachedMasterSheetObjects_(ss,societyCode,"Property Master",false),
        ownerships:cachedMasterSheetObjects_(ss,societyCode,"Ownership History",false),
        owners:cachedMasterSheetObjects_(ss,societyCode,"Owner Master",false),
        rates:cachedMasterSheetObjects_(ss,societyCode,"Rate Master",false),
        mappings:cachedMasterSheetObjects_(ss,societyCode,"Rate Property Mapping",false),
        existingInvoices:sheetObjects_(sh)
      };
      const advCtx=anyAdjustAdvance?prepareAdvanceReceiptsPool_(ss,session):null;
      const now=new Date();
      const seqByPrefix={};
      const generatedInvoices=[],failures=[],duplicates=[];
      const recordsToWrite=[],allocationsToWrite=[],journalJobs=[],auditEntries=[];
      const advanceUsageByInvoiceId={};
      let totalAmount=0,totalAdvanceAdjusted=0,totalOutstandingAmount=0;
      const norm=v=>String(v==null?"":v).trim().toUpperCase();
      items.forEach(item=>{
        const flatLookup=ctx.props.find(p=>norm(p.PropertyID)===norm(item&&item.propertyId));
        const flatNo=String((item&&item.flatNo)||(flatLookup&&flatLookup.Flat_No)||(item&&item.propertyId)||"").trim();
        try{
          const built=processSingleInvoiceItem_(ctx,session,item||{},(purposeStr,billingDateStr)=>{
            const purposeCode=resolveInvoicePurposeCode_(purposeStr);
            const fyCode=invoiceBillingDateFyCode_(billingDateStr);
            const prefixKey=societyCode+"/"+purposeCode+"/"+fyCode;
            if(seqByPrefix[prefixKey]===undefined){
              seqByPrefix[prefixKey]=nextFormattedInvoiceSeed_(ctx.existingInvoices,societyCode,purposeCode,fyCode);
            }
            const nextSeq=seqByPrefix[prefixKey]+1;
            seqByPrefix[prefixKey]=nextSeq;
            return prefixKey+"/"+String(nextSeq).padStart(4,"0");
          });
          const invoiceNo=built.record.Invoice_Number;
          const shouldAdjustItem=Boolean(item&&item.adjustAdvance!==undefined?item.adjustAdvance:defaultAdjustAdvance);
          let advPlan={adjustedAmount:0,outstandingAmount:built.net,allocations:[],journalJobs:[],usages:[]};
          if(shouldAdjustItem&&advCtx){
            advPlan=planFifoAdvanceForInvoice_(advCtx,built.record,built.own,session,now);
          }
          recordsToWrite.push(built.record);
          ctx.existingInvoices.push(built.record);
          journalJobs.push({
            sourceType:"Invoice",
            sourceId:built.record.InvoiceID,
            journalDate:now,
            entries:[
              {accountName:"Accounts Receivable",accountType:"Asset",debit:built.net,credit:0,propertyId:built.record.PropertyID,ownershipId:built.own.Ownership_ID,invoiceId:built.record.InvoiceID,narration:"Invoice "+invoiceNo},
              {accountName:String(built.rate.Purpose||"Maintenance")+" Income",accountType:"Income",debit:0,credit:built.net,propertyId:built.record.PropertyID,ownershipId:built.own.Ownership_ID,invoiceId:built.record.InvoiceID,narration:"Invoice "+invoiceNo}
            ]
          });
          advPlan.allocations.forEach(al=>allocationsToWrite.push(al));
          advPlan.journalJobs.forEach(jj=>journalJobs.push(jj));
          if(advPlan.usages.length)advanceUsageByInvoiceId[built.record.InvoiceID]=advPlan.usages;
          auditEntries.push({
            action:"CREATE",
            module:"Invoice_Register",
            recordId:built.record.InvoiceID,
            remarks:"Batch invoice generated; Net amount="+built.net+(advPlan.adjustedAmount>0?", Advance adjusted="+advPlan.adjustedAmount+", Outstanding="+advPlan.outstandingAmount:""),
            oldValue:"",
            newValue:built.record
          });
          generatedInvoices.push(Object.assign({},built.record,{Created_By_Name:session.fullName||"",Approved_By_Name:session.fullName||""}));
          totalAmount=fundMoney_(totalAmount+built.net);
          totalAdvanceAdjusted=fundMoney_(totalAdvanceAdjusted+advPlan.adjustedAmount);
          totalOutstandingAmount=fundMoney_(totalOutstandingAmount+advPlan.outstandingAmount);
        }catch(err){
          const msg=safeError_(err);
          const entry={propertyId:String(item&&item.propertyId||""),flatNo,reason:msg};
          if(err&&err.isDuplicate)duplicates.push(entry);
          else failures.push(entry);
        }
      });
      const modifiedReceipts=advCtx?advCtx.pool.filter(x=>x.dirty):[];
      writeOperation_(ledger,opId,"generateInvoicesBatch","BATCH-"+opId.slice(0,12),"STARTED",{});
      if(recordsToWrite.length){
        const prevRows={
          inv:sh.getLastRow(),
          bill:advCtx&&advCtx.billSheet?advCtx.billSheet.getLastRow():0,
          jrn:journalSheet_(ss).getLastRow(),
          vr:voucherRegisterSheet_(ss).getLastRow(),
          jd:journalDetailsSheet_(ss).getLastRow()
        };
        try{
          appendBatchByHeaders_(sh,recordsToWrite);
          if(allocationsToWrite.length&&advCtx&&advCtx.billSheet){
            appendBatchByHeaders_(advCtx.billSheet,allocationsToWrite);
          }
          modifiedReceipts.forEach(item=>{
            if(item.rowIdx>1){
              updateRowWithHeaders_(advCtx.recSheet,advCtx.recHeaders,item.rowIdx,{Unallocated_Amount:item.availableAdvance},["Transaction_ID","Receipt_Number","Received_Amount"],advCtx.recRaw[item.rowIdx-1]);
            } else {
              const rf=rowById_(advCtx.recSheet,"Transaction_ID",item.txnId);
              if(rf)updateByHeaders_(advCtx.recSheet,rf.row,{Unallocated_Amount:item.availableAdvance},["Transaction_ID","Receipt_Number","Received_Amount"]);
            }
          });
          postJournalEntriesBatch_(ss,journalJobs,session);
          auditEventBatch_(session,auditEntries);
        }catch(writeErr){
          rollbackAdvanceCommit_(ss,sh,advCtx,modifiedReceipts,prevRows);
          throw writeErr;
        }
      }
      const receiptUpdates=modifiedReceipts.map(item=>({
        Transaction_ID:item.txnId,
        Receipt_Number:item.receiptNo,
        Unallocated_Amount:item.availableAdvance,
        Previous_Unallocated_Amount:item.originalUnallocated
      }));
      const summary={
        totalSelected:items.length,
        successCount:generatedInvoices.length,
        failedCount:failures.length,
        duplicateCount:duplicates.length,
        totalAmount:totalAmount,
        totalAdvanceAdjusted:totalAdvanceAdjusted,
        totalOutstandingAmount:totalOutstandingAmount
      };
      const payload={summary,generatedInvoices,failures,duplicates,allocationRows:allocationsToWrite,receiptUpdates,advanceUsageByInvoiceId};
      writeOperation_(ledger,opId,"generateInvoicesBatch","BATCH-"+opId.slice(0,12),"DONE",payload);
      if(modifiedReceipts.length)clearFundBalanceCache_(session.societyCode);
      if(generatedInvoices.length>0)bumpDashboardCacheVersion_(session.societyCode);
      return json_({status:"success",data:payload});
    }finally{lock.releaseLock();}
  } finally {
    exitRequestContext_();
  }
}

function reconcileAdvanceBalances_(session,body){
  enterRequestContext_();
  try{
    const vs=resolveViewSession_(session,body||{});
    if(vs.adminResidentPreview)throw new Error("Resident Preview Mode is read-only for Admin. Switch back to Admin view to perform actions.");
    requireRole_(vs,FINANCE_ROLES.paymentVerify);
    requirePermission_(vs,"Payments","Can_Edit",vs.role);
    requirePermission_(vs,"Bill Wise Details","Can_Edit",vs.role);
    const opId=requireOperationId_(body);
    const norm=v=>String(v==null?"":v).trim().toUpperCase();
    const lock=LockService.getScriptLock();
    lock.waitLock(20000);
    try{
      const {ss,sh:recSh}=societySheet_(session,"Fund Inflow Register");
      const billSh=societySheet_(session,"Bill Wise Details").sh;
      const ledger=operationLedger_(ss);
      const prior=findOperation_(ledger,opId);
      if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
      if(prior)throw new Error("A previous advance reconciliation is incomplete; reconcile it before retrying.");

      const recRaw=rawSheetValues_(recSh);
      const recHeaders=recRaw.length?recRaw[0].map(h=>String(h).trim()):headerMap_(recSh);
      const billRaw=rawSheetValues_(billSh);
      const billHeaders=billRaw.length?billRaw[0].map(h=>String(h).trim()):headerMap_(billSh);
      const recRows=sheetObjects_(recSh);
      const billRows=sheetObjects_(billSh);

      const validAllocatedByTxn={};
      const validAllocCountByTxn={};
      const legacyAnyByTxn={};
      const legacyRowsToMarkVoid=[];

      billRows.forEach(b=>{
        const txnKey=norm(rowField_(b,["Transaction_ID","TransactionID","Txn_ID"]));
        if(isInvalidLegacyAllocationRow_(b)){
          if(txnKey)legacyAnyByTxn[txnKey]=true;
          if(!isLegacyReconciledAllocationRow_(b)){
            legacyRowsToMarkVoid.push(b);
          }
          return;
        }
        if(isExcludedAllocationRow_(b))return;
        const amt=Math.max(0,fundMoney_(b.Allocated_Amount!==undefined&&b.Allocated_Amount!==""?b.Allocated_Amount:(b.Allocation_Amount!==undefined&&b.Allocation_Amount!==""?b.Allocation_Amount:b.Allocated_Amt)));
        if(txnKey&&amt>0){
          validAllocatedByTxn[txnKey]=fundMoney_((validAllocatedByTxn[txnKey]||0)+amt);
          validAllocCountByTxn[txnKey]=(validAllocCountByTxn[txnKey]||0)+1;
        }
      });

      const receiptsToUpdate=[];
      recRows.forEach(r=>{
        const st=String(rowField_(r,["Receipt_Status","Status"])||"").trim().toLowerCase();
        if(st!=="confirmed")return;
        const txnId=String(rowField_(r,["Transaction_ID","TransactionID","Txn_ID"])||"").trim();
        const txnKey=norm(txnId);
        if(!txnKey)return;
        const receivedAmt=Math.max(0,fundMoney_(rowField_(r,["Received_Amount","Amount_Received","Receipt_Amount"])));
        const validAllocated=Math.max(0,fundMoney_(validAllocatedByTxn[txnKey]||0));
        const validCount=validAllocCountByTxn[txnKey]||0;
        const hadLegacy=Boolean(legacyAnyByTxn[txnKey]);
        const currentUnalloc=Math.max(0,fundMoney_(rowField_(r,["Unallocated_Amount","Unallocated_Amt","Advance_Balance"])));
        const formulaAvailable=Math.max(0,fundMoney_(receivedAmt-validAllocated));
        const targetUnalloc=(validCount>0||hadLegacy)?formulaAvailable:Math.min(receivedAmt,currentUnalloc);
        if(Math.abs(currentUnalloc-targetUnalloc)>0.009){
          receiptsToUpdate.push({
            rec:r,
            txnId,
            receiptNo:String(rowField_(r,["Receipt_Number","Receipt_No","ReceiptNo"])||"").trim(),
            previousUnallocated:currentUnalloc,
            reconciledUnallocated:targetUnalloc
          });
        }
      });

      writeOperation_(ledger,opId,"reconcileAdvanceBalances","RECON-"+opId.slice(0,12),"STARTED",{});
      const voidedAllocationIds=[];
      legacyRowsToMarkVoid.forEach(row=>{
        const rowIdx=Number(row.__row||0);
        const existingRemarks=String(rowField_(row,["Remarks"])||"").trim();
        const tag="[RECONCILED_LEGACY_ADVANCE] Ignored legacy unallocated placeholder; balance maintained in Fund Inflow Register";
        const nextRemarks=existingRemarks?(existingRemarks+" | "+tag):tag;
        const patch={Allocation_Status:"Void",Status:"Void",Remarks:nextRemarks};
        if(rowIdx>1){
          updateRowWithHeaders_(billSh,billHeaders,rowIdx,patch,["Allocation_ID","Transaction_ID"],billRaw[rowIdx-1]);
        } else {
          const bf=rowById_(billSh,"Allocation_ID",row.Allocation_ID);
          if(bf)updateByHeaders_(billSh,bf.row,patch,["Allocation_ID","Transaction_ID"]);
        }
        if(row.Allocation_ID)voidedAllocationIds.push(String(row.Allocation_ID));
      });

      const updatedReceipts=[];
      receiptsToUpdate.forEach(u=>{
        const rowIdx=Number(u.rec.__row||0);
        if(rowIdx>1){
          updateRowWithHeaders_(recSh,recHeaders,rowIdx,{Unallocated_Amount:u.reconciledUnallocated},["Transaction_ID","Receipt_Number","Received_Amount"],recRaw[rowIdx-1]);
        } else {
          const rf=rowById_(recSh,"Transaction_ID",u.txnId);
          if(rf)updateByHeaders_(recSh,rf.row,{Unallocated_Amount:u.reconciledUnallocated},["Transaction_ID","Receipt_Number","Received_Amount"]);
        }
        updatedReceipts.push({
          Transaction_ID:u.txnId,
          Receipt_Number:u.receiptNo,
          Previous_Unallocated_Amount:u.previousUnallocated,
          Unallocated_Amount:u.reconciledUnallocated
        });
      });

      const result={
        voidedLegacyRowsCount:voidedAllocationIds.length,
        voidedAllocationIds,
        updatedReceiptsCount:updatedReceipts.length,
        updatedReceipts
      };
      writeOperation_(ledger,opId,"reconcileAdvanceBalances","RECON-"+opId.slice(0,12),"DONE",result);
      clearFundBalanceCache_(session.societyCode);
      bumpDashboardCacheVersion_(session.societyCode);
      auditEvent_(session,"UPDATE","Fund Inflow Register","ADVANCE-RECONCILE","Reconciled advance balances; voidedLegacyRows="+voidedAllocationIds.length+", updatedReceipts="+updatedReceipts.length,"",result);
      return json_({status:"success",data:result});
    }finally{lock.releaseLock();}
  }finally{
    exitRequestContext_();
  }
}
function cancelInvoice_(session,body){
  enterRequestContext_();
  try {
    const viewSession=resolveViewSession_(session,body||{});
    requireRole_(viewSession,["Admin"]);const op=requireOperationId_(body),invoiceId=cleanText_(body.invoiceId,100),reason=cleanText_(body.reason,300);
    if(!reason)throw new Error("Invoice cancellation reason is required.");
    const lock=LockService.getScriptLock();lock.waitLock(15000);
    try{
      const ss=openSsCached_(session.databaseId),ledger=operationLedger_(ss),prior=findOperation_(ledger,op);
      if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true});
      if(prior)throw new Error("Previous invoice cancellation is incomplete; reconcile before retrying.");
      const sh=societySheet_(session,"Invoice_Register").sh,found=rowById_(sh,"InvoiceID",invoiceId);if(!found)throw new Error("Invoice not found.");
      const inv=objectFromRow_(found.headers,found.values);if(inv.Invoice_Status==="Cancelled")throw new Error("Invoice is already cancelled.");
      if(Number(inv.Paid_Amount||0)>0)throw new Error("An invoice with received payments cannot be cancelled. Post a reviewed credit/reversal workflow instead.");
      writeOperation_(ledger,op,"cancelInvoice",invoiceId,"STARTED",{});
      updateByHeaders_(sh,found.row,{Invoice_Status:"Cancelled",Cancellation_Reason:reason,Cancelled_By:session.userId,Cancelled_At:new Date()},["InvoiceID","Invoice_Number"]);
      const amount=Number(inv.Net_Charge_Amount||0);
      if(amount>0)postJournalEntry_(ss,"Invoice Reversal",invoiceId,new Date(),[{accountName:String(inv.Purpose||"Maintenance")+" Income",accountType:"Income",debit:amount,credit:0,propertyId:inv.PropertyID,ownershipId:inv.Ownership_ID,narration:"Cancel invoice "+inv.Invoice_Number},{accountName:"Accounts Receivable",accountType:"Asset",debit:0,credit:amount,propertyId:inv.PropertyID,ownershipId:inv.Ownership_ID,narration:"Cancel invoice "+inv.Invoice_Number}],session);
      auditEvent_(session,"CANCEL","Invoice_Register",invoiceId,reason,inv,{Invoice_Status:"Cancelled"});
      writeOperation_(ledger,op,"cancelInvoice",invoiceId,"DONE",{invoiceId});
      bumpDashboardCacheVersion_(session.societyCode);
      return json_({status:"success",data:{invoiceId,status:"Cancelled"}});
    }finally{lock.releaseLock();}
  } finally {
    exitRequestContext_();
  }
}

function submitPayment_(session,body){
  enterRequestContext_();
  try {
    const viewSession=resolveViewSession_(session,body||{});
    if(viewSession.adminResidentPreview)throw new Error("Resident Preview Mode is read-only for Admin. Switch back to Admin view to perform actions.");
    const residentPreview=Boolean(body.viewAsResident)&&["Committee","Accountant"].includes(session.role);
    if(residentPreview){if(!session.propertyId||!session.ownershipId||String(body.propertyId||"").trim().toUpperCase()!==String(session.propertyId).trim().toUpperCase()||String(body.ownershipId||"").trim().toUpperCase()!==String(session.ownershipId).trim().toUpperCase())throw new Error("Resident preview payment is restricted to your linked property and ownership.");requirePermission_(session,"Pay Now","Can_Create","Resident");}
    else if(viewSession.role==="Resident")requirePermission_(viewSession,"Pay Now","Can_Create","Resident");
    else {requireRole_(viewSession,FINANCE_ROLES.paymentSubmit);requirePermission_(viewSession,"Payments","Can_Create",viewSession.role);}
    const opId=requireOperationId_(body),amount=Number(body.amount);if(!isFinite(amount)||amount<=0||amount>100000000)throw new Error("Payment amount must be greater than zero and within the permitted limit.");if(["UPI","NEFT","IMPS","Cheque","Cash","Card"].indexOf(String(body.mode))<0)throw new Error("Invalid payment mode.");const propertyId=viewSession.role==="Resident"||residentPreview?(cleanText_(body.propertyId,80)||String(session.propertyId||"")):cleanText_(body.propertyId,80);if(viewSession.role==="Resident"){if(!String(session.propertyId||"").trim())throw new Error("Your PropertyID is not assigned.");if(!String(session.ownershipId||"").trim())throw new Error("Your Ownership_ID is not assigned.");}assertPropertyAccess_(session,propertyId);const requestedOwnershipId=viewSession.role==="Resident"||residentPreview?(cleanText_(body.ownershipId,80)||String(session.ownershipId||"")):cleanText_(body.ownershipId,80);if((viewSession.role==="Resident"||residentPreview)&&String(requestedOwnershipId).trim().toUpperCase()!==String(session.ownershipId||"").trim().toUpperCase())throw new Error("You may submit payments only for your assigned Ownership_ID.");const ownershipSession=residentPreview?Object.assign({},session,{role:"Resident"}):session;const own=assertOwnership_(ownershipSession,propertyId,requestedOwnershipId,body.ownerId);
    const norm=v=>String(v==null?"":v).trim().toUpperCase();
    const lock=LockService.getScriptLock();lock.waitLock(15000);try{const {ss,sh}=societySheet_(session,"Fund Inflow Register"),ledger=operationLedger_(ss),prior=findOperation_(ledger,opId);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});if(prior)throw new Error("A previous payment submission is incomplete; reconcile it before retrying.");
      const ref=cleanText_(body.reference,120);if(String(body.mode||"")!=="Cash"&&!ref)throw new Error("Payment transaction reference is required for non-cash payments.");if(ref){const existing=sheetObjects_(sh).find(r=>String(r.Received_Reference||"")===ref&&norm(r.PropertyID)===norm(propertyId)&&String(r.Receipt_Status||"")!=="Cancelled");if(existing)throw new Error("This payment reference has already been submitted.");}
      const requestedInvoices=Array.isArray(body.invoiceIds)?body.invoiceIds:[];if(requestedInvoices.length){const invoiceRows=sheetObjects_(societySheet_(session,"Invoice_Register").sh);requestedInvoices.forEach(iid=>{const inv=invoiceRows.find(x=>norm(x.InvoiceID)===norm(iid));if(!inv||norm(inv.PropertyID)!==norm(propertyId)||norm(inv.Ownership_ID)!==norm(own.Ownership_ID)||String(inv.Invoice_Status)==="Cancelled")throw new Error("One or more selected invoices are invalid for this ownership period.");});}
      const bankId=cleanText_(body.bankAccount,80);if(bankId){const bankRows=cachedMasterSheetObjects_(ss,session.societyCode,"Bank Account Master",false);if(!bankRows.some(b=>String(b.BankAccount_ID)===bankId&&String(b.Status||"Active")==="Active"))throw new Error("Selected bank account is not active.");}
      const verifiedPropertyId=cleanText_(own.PropertyID||propertyId,80);
      const verifiedOwnershipId=cleanText_(own.Ownership_ID||requestedOwnershipId,80);
      const verifiedOwnerId=cleanText_(own.OwnerID||body.ownerId,80);
      const prop=cachedMasterSheetObjects_(ss,session.societyCode,"Property Master",false).find(x=>norm(rowField_(x,["PropertyID","Property_ID","Property ID"]))===norm(verifiedPropertyId));const owner=cachedMasterSheetObjects_(ss,session.societyCode,"Owner Master",false).find(x=>norm(rowField_(x,["OwnerID","Owner_ID","Owner ID"]))===norm(verifiedOwnerId));const receiptNo="";const transactionId=nextUniqueTransactionId_(sh);
      const flatNoVal=prop?(rowField_(prop,["Flat_No","Flat No.","Flat No"])||""):"";const ownerNameVal=owner?(rowField_(owner,["Owner_Name","Owner Name"])||""):"";
      const record={Transaction_ID:transactionId,Receipt_Number:receiptNo,Date_Of_Received:new Date(),PropertyID:verifiedPropertyId,Ownership_ID:verifiedOwnershipId,OwnerID:verifiedOwnerId,"Flat No.":flatNoVal,Flat_No:flatNoVal,"Owner Name":ownerNameVal,Owner_Name:ownerNameVal,Received_Amount:amount,Received_Mode:cleanText_(body.mode,30),Received_Reference:ref,Bank_Account:viewSession.role==="Resident"||residentPreview?"":cleanText_(body.bankAccount,80),Unallocated_Amount:amount,Remarks:cleanText_(body.remarks,300),File_Reference:cleanText_(body.fileReference,300),Created_By:session.userId,Created_At:new Date(),Receipt_Status:"Pending Verification"};writeOperation_(ledger,opId,"submitPayment",transactionId,"STARTED",{});appendByHeaders_(sh,record);writeOperation_(ledger,opId,"submitPayment",transactionId,"DONE",{transactionId,receiptNo,amount});auditEvent_(session,"CREATE","Fund Inflow Register",transactionId,"Payment submitted; Amount="+amount,"",record);bumpDashboardCacheVersion_(session.societyCode);return json_({status:"success",data:{transactionId,receiptNo,amount,status:"Pending Verification",receipt:record}});
    }finally{lock.releaseLock();}
  } finally {
    exitRequestContext_();
  }
}
function confirmPayment_(session,body){const vs=resolveViewSession_(session,body||{});requirePermission_(vs,"Payments","Can_Approve",vs.role);return settlePayment_(vs,body,false);}
function rejectPayment_(session,body){const vs=resolveViewSession_(session,body||{});requireRole_(vs,FINANCE_ROLES.paymentVerify);requirePermission_(vs,"Payments","Can_Approve",vs.role);const reason=cleanText_(body.reason,300);if(!reason)throw new Error("Rejection reason is required.");const lock=LockService.getScriptLock();lock.waitLock(15000);try{const {ss,sh}=societySheet_(session,"Fund Inflow Register"),ledger=operationLedger_(ss),op=requireOperationId_(body),prior=findOperation_(ledger,op);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true});if(prior)throw new Error("A previous payment rejection is incomplete; reconcile it before retrying.");const priorTxn=findOperationByActionRecord_(ledger,"rejectPayment",body.transactionId);if(priorTxn){if(priorTxn.status==="DONE")return json_({status:"success",duplicate:true});throw new Error("A previous rejection for this payment is incomplete; reconcile it before retrying.");}const f=rowById_(sh,"Transaction_ID",body.transactionId);if(!f)throw new Error("Payment not found.");const rec=objectFromRow_(f.headers,f.values);if(rec.Receipt_Status!=="Pending Verification")throw new Error("Only pending payments can be rejected.");writeOperation_(ledger,op,"rejectPayment",body.transactionId,"STARTED",{});updateByHeaders_(sh,f.row,{Receipt_Status:"Rejected",Remarks:String(rec.Remarks||"")+" | Rejected: "+reason},["Transaction_ID","Receipt_Number"]);writeOperation_(ledger,op,"rejectPayment",body.transactionId,"DONE",{transactionId:body.transactionId});bumpDashboardCacheVersion_(session.societyCode);auditEvent_(session,"CANCEL","Fund Inflow Register",body.transactionId,reason,rec,{Receipt_Status:"Rejected"});return json_({status:"success"});}finally{lock.releaseLock();}}
function settlePayment_(session,body,allowConfirmedAdvance){
  enterRequestContext_();
  try {
    const vs=session.isPreview!==undefined?session:resolveViewSession_(session,body||{});requireRole_(vs,FINANCE_ROLES.paymentVerify);const norm=v=>String(v==null?"":v).trim().toUpperCase();const op=requireOperationId_(body),lock=LockService.getScriptLock();lock.waitLock(20000);try{const {ss,sh}=societySheet_(session,"Fund Inflow Register"),ledger=operationLedger_(ss),prior=findOperation_(ledger,op);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});if(prior)throw new Error("A previous payment confirmation is incomplete; reconcile it before retrying.");const actionKey=allowConfirmedAdvance?"allocatePayment":"confirmPayment";if(!allowConfirmedAdvance){const priorTxn=findOperationByActionRecord_(ledger,"confirmPayment",body.transactionId);if(priorTxn){if(priorTxn.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(priorTxn.result)});throw new Error("A previous confirmation for this payment is incomplete; reconcile it before retrying.");}}const found=rowById_(sh,"Transaction_ID",body.transactionId);if(!found)throw new Error("Payment not found.");const receipt=objectFromRow_(found.headers,found.values);const status=String(receipt.Receipt_Status||"").trim();const isPending=status==="Pending Verification";const isConfirmedAdvance=Boolean(allowConfirmedAdvance)&&status==="Confirmed";if(!isPending&&!isConfirmedAdvance)throw new Error(allowConfirmedAdvance?"Only pending or confirmed advance payments can be allocated.":"Only pending payments can be confirmed.");const allocations=Array.isArray(body.allocations)?body.allocations:[];if(isConfirmedAdvance&&!allocations.length)throw new Error("Select at least one invoice to allocate advance balance.");let remaining=isConfirmedAdvance?Math.max(0,Number(receipt.Unallocated_Amount||0)):Number(receipt.Received_Amount),totalAllocated=0;if(isConfirmedAdvance&&remaining<=0)throw new Error("No unallocated advance balance remains on this receipt.");const invSh=societySheet_(session,"Invoice_Register").sh,billSh=societySheet_(session,"Bill Wise Details").sh;
      const invRaw=rawSheetValues_(invSh),invHeaders=invRaw.length?invRaw[0].map(h=>String(h).trim()):headerMap_(invSh),invIdCol=invHeaders.indexOf("InvoiceID"),invRowIndexByUpper={};
      const invoiceRows=sheetObjects_(invSh);
      if(invIdCol>=0){for(let r=1;r<invRaw.length;r++){const k=norm(invRaw[r][invIdCol]);if(k)invRowIndexByUpper[k]=r+1;}}
      const toWrite=[],seenInvoiceIds={};
      allocations.forEach(a=>{if(seenInvoiceIds[norm(a.invoiceId)])throw new Error("Duplicate invoice allocation was supplied.");seenInvoiceIds[norm(a.invoiceId)]=true;const inv=invoiceRows.find(x=>norm(x.InvoiceID)===norm(a.invoiceId));if(!inv)throw new Error("Invoice not found: "+a.invoiceId);if(norm(inv.PropertyID)!==norm(receipt.PropertyID))throw new Error("Payment can only be allocated to invoices for the same property.");if(norm(inv.Ownership_ID)!==norm(receipt.Ownership_ID))throw new Error("Invoice ownership period does not match payment ownership.");const out=Math.max(0,Number(inv.Outstanding_Amount||0)),amt=Number(a.amount);if(!isFinite(amt)||amt<=0||amt>out||amt>remaining)throw new Error("Invalid allocation amount.");const after=out-amt;toWrite.push({invoice:inv,amount:amt,before:out,after});remaining-=amt;totalAllocated+=amt;});
      let bankId=String(receipt.Bank_Account||""),receiptNo=String(receipt.Receipt_Number||""),bf=null,bankRec=null;
      if(isPending){
        const bankSh=societySheet_(session,"Bank Account Master").sh;bf=bankId?rowById_(bankSh,"BankAccount_ID",bankId):null;if(!bf){const activeBanks=cachedMasterSheetObjects_(ss,session.societyCode,"Bank Account Master",false).filter(b=>String(b.Status||"Active")==="Active");const defaultBank=activeBanks.find(b=>String(b.Is_Default||"").toLowerCase()==="true"||String(b.Is_Default||"")==="1")||activeBanks[0];if(defaultBank){bankId=String(defaultBank.BankAccount_ID);bf=rowById_(bankSh,"BankAccount_ID",bankId);}}if(!bf)throw new Error("No active bank account is configured; payment confirmation was not completed.");receiptNo=nextReceiptNumber_(sh,receipt.Date_Of_Received||new Date());bankRec=objectFromRow_(bf.headers,bf.values);
      }
      writeOperation_(ledger,op,actionKey,body.transactionId,"STARTED",{});
      const nowAlloc=new Date(),writtenAllocations=[];
      toWrite.forEach(x=>{
        const rowIdx=invRowIndexByUpper[norm(x.invoice.InvoiceID)]||x.invoice.__row;
        if(rowIdx){
          updateRowWithHeaders_(invSh,invHeaders,rowIdx,{Paid_Amount:Number(x.invoice.Paid_Amount||0)+x.amount,Outstanding_Amount:x.after,Invoice_Status:x.after<=0?"Paid":"Partially Paid"},["InvoiceID","Invoice_Number"],invRaw[rowIdx-1]);
        } else {
          const f=rowById_(invSh,"InvoiceID",x.invoice.InvoiceID);
          updateByHeaders_(invSh,f.row,{Paid_Amount:Number(x.invoice.Paid_Amount||0)+x.amount,Outstanding_Amount:x.after,Invoice_Status:x.after<=0?"Paid":"Partially Paid"},["InvoiceID","Invoice_Number"]);
        }
        const allocation={Allocation_ID:"ALC-"+randomHex_(7),Transaction_ID:receipt.Transaction_ID,InvoiceID:x.invoice.InvoiceID,PropertyID:receipt.PropertyID,Ownership_ID:receipt.Ownership_ID,OwnerID:receipt.OwnerID,Invoice_Number:x.invoice.Invoice_Number,Invoice_Amount:x.invoice.Net_Charge_Amount,Previously_Paid:x.invoice.Paid_Amount,Outstanding_Before:x.before,Allocated_Amount:x.amount,Outstanding_After:x.after,Allocation_Date:nowAlloc,Created_By:session.userId,Created_At:nowAlloc};
        writtenAllocations.push(allocation);
      });
      if(writtenAllocations.length)appendBatchByHeaders_(billSh,writtenAllocations);
      if(isPending){
        const bankSh=societySheet_(session,"Bank Account Master").sh;
        updateByHeaders_(bankSh,bf.row,{Current_Balance:Number(bankRec.Current_Balance||0)+Number(receipt.Received_Amount)},["BankAccount_ID","Account_Number"]);
        updateByHeaders_(sh,found.row,{Receipt_Status:"Confirmed",Unallocated_Amount:remaining,Bank_Account:bankId,Receipt_Number:receiptNo},["Transaction_ID"]);
        const journalEntries=[{accountName:"Bank: "+String(bankRec.Bank_Name||bankRec.Account_Name||bankId),accountType:"Asset",debit:Number(receipt.Received_Amount),credit:0,propertyId:receipt.PropertyID,ownershipId:receipt.Ownership_ID,narration:"Receipt "+receiptNo}];
        if(totalAllocated>0)journalEntries.push({accountName:"Accounts Receivable",accountType:"Asset",debit:0,credit:totalAllocated,propertyId:receipt.PropertyID,ownershipId:receipt.Ownership_ID,narration:"Allocation for receipt "+receiptNo});
        if(remaining>0)journalEntries.push({accountName:"Resident Advances",accountType:"Liability",debit:0,credit:remaining,propertyId:receipt.PropertyID,ownershipId:receipt.Ownership_ID,narration:"Unallocated advance "+receiptNo});
        postJournalEntry_(ss,"Receipt",receipt.Transaction_ID,new Date(),journalEntries,session);
      } else {
        updateByHeaders_(sh,found.row,{Unallocated_Amount:remaining},["Transaction_ID","Receipt_Number"]);
        if(totalAllocated>0){
          postJournalEntry_(ss,"ReceiptAllocation",receipt.Transaction_ID+"-"+op.slice(-6),new Date(),[
            {accountName:"Resident Advances",accountType:"Liability",debit:totalAllocated,credit:0,propertyId:receipt.PropertyID,ownershipId:receipt.Ownership_ID,narration:"Advance allocation for receipt "+(receiptNo||receipt.Transaction_ID)},
            {accountName:"Accounts Receivable",accountType:"Asset",debit:0,credit:totalAllocated,propertyId:receipt.PropertyID,ownershipId:receipt.Ownership_ID,narration:"Advance allocation for receipt "+(receiptNo||receipt.Transaction_ID)}
          ],session);
        }
      }
      const resolvedBankName=bankRec?String(bankRec.Bank_Name||bankRec.Account_Name||""):"";
      const result={transactionId:receipt.Transaction_ID,receiptNo,bankAccount:bankId,bankName:resolvedBankName,allocated:totalAllocated,unallocated:remaining,approvedBy:session.userId,approvedByName:session.fullName||"",allocationRows:writtenAllocations};writeOperation_(ledger,op,actionKey,receipt.Transaction_ID,"DONE",result);clearFundBalanceCache_(session.societyCode);bumpDashboardCacheVersion_(session.societyCode);auditEvent_(session,"ALLOCATE","Fund Inflow Register",receipt.Transaction_ID,"Allocated="+totalAllocated+", advance="+remaining,receipt,{Receipt_Status:"Confirmed",Receipt_Number:receiptNo,Unallocated_Amount:remaining,Bank_Account:bankId});return json_({status:"success",data:result});
    }finally{lock.releaseLock();}
  } finally {
    exitRequestContext_();
  }
}
function allocatePayment_(session,body){const vs=resolveViewSession_(session,body||{});requirePermission_(vs,"Bill Wise Details","Can_Edit",vs.role);return settlePayment_(vs,body,true);}
function parsePaymentReceivedDate_(raw){
  if(raw instanceof Date&&!isNaN(raw.getTime()))return raw;
  const str=cleanText_(raw||"",40);
  if(!str)return new Date();
  const isoMatch=str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(isoMatch){
    const y=Number(isoMatch[1]),m=Number(isoMatch[2]),d=Number(isoMatch[3]);
    const dt=new Date(y,m-1,d,12,0,0,0);
    if(dt.getFullYear()===y&&dt.getMonth()===m-1&&dt.getDate()===d)return dt;
    throw new Error("Invalid Date_Of_Received.");
  }
  const parsed=new Date(str);
  if(isNaN(parsed.getTime()))throw new Error("Invalid Date_Of_Received.");
  return parsed;
}
function recordConfirmedPayment_(session,body){
  enterRequestContext_();
  try {
    const vs=resolveViewSession_(session,body||{});
    requireRole_(vs,FINANCE_ROLES.paymentVerify);
    requirePermission_(vs,"Payments","Can_Create",vs.role);
    requirePermission_(vs,"Payments","Can_Approve",vs.role);
    const allocations=Array.isArray(body.allocations)?body.allocations:[];
    if(allocations.length)requirePermission_(vs,"Bill Wise Details","Can_Edit",vs.role);
    const opId=requireOperationId_(body);
    const amount=fundMoney_(body.amount);
    if(!isFinite(amount)||amount<=0||amount>100000000)throw new Error("Payment amount must be greater than zero and within the permitted limit.");
    const mode=cleanText_(body.mode,30);
    if(["UPI","NEFT","IMPS","Cheque","Cash","Card"].indexOf(mode)<0)throw new Error("Invalid payment mode.");
    const propertyId=cleanText_(body.propertyId,80);
    if(!propertyId)throw new Error("PropertyID is required.");
    const requestedOwnershipId=cleanText_(body.ownershipId,80);
    if(!requestedOwnershipId)throw new Error("Ownership_ID is required.");
    const receivedDate=parsePaymentReceivedDate_(body.dateOfReceived);
    const own=assertOwnership_(session,propertyId,requestedOwnershipId,body.ownerId);
    const verifiedPropertyId=cleanText_(own.PropertyID||propertyId,80);
    const verifiedOwnershipId=cleanText_(own.Ownership_ID||requestedOwnershipId,80);
    const verifiedOwnerId=cleanText_(own.OwnerID||body.ownerId,80);
    const norm=v=>String(v==null?"":v).trim().toUpperCase();
    const lock=LockService.getScriptLock();lock.waitLock(20000);
    try{
      const {ss,sh}=societySheet_(session,"Fund Inflow Register"),ledger=operationLedger_(ss);
      const prior=findOperation_(ledger,opId);
      if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
      if(prior)throw new Error("A previous payment submission is incomplete; reconcile it before retrying.");
      const ref=cleanText_(body.reference,120);
      if(mode!=="Cash"&&!ref)throw new Error("Payment transaction reference is required for non-cash payments.");
      const existingReceipts=sheetObjects_(sh);
      if(ref){
        const dupRef=existingReceipts.find(r=>String(r.Received_Reference||"")===ref&&norm(rowField_(r,["PropertyID","Property_ID","Property ID"]))===norm(verifiedPropertyId)&&["Cancelled","Rejected"].indexOf(String(r.Receipt_Status||""))<0);
        if(dupRef)throw new Error("This payment reference has already been submitted.");
      }
      const bankSh=societySheet_(session,"Bank Account Master").sh;
      let bankId=cleanText_(body.bankAccount,80),bf=bankId?rowById_(bankSh,"BankAccount_ID",bankId):null;
      if(!bf){
        const activeBanks=cachedMasterSheetObjects_(ss,session.societyCode,"Bank Account Master",false).filter(b=>String(b.Status||"Active")==="Active");
        const defaultBank=activeBanks.find(b=>String(b.Is_Default||"").toLowerCase()==="true"||String(b.Is_Default||"")==="1")||activeBanks[0];
        if(defaultBank){bankId=String(defaultBank.BankAccount_ID);bf=rowById_(bankSh,"BankAccount_ID",bankId);}
      }
      if(!bf)throw new Error("No active bank account is configured; payment confirmation was not completed.");
      const bankRec=objectFromRow_(bf.headers,bf.values);
      if(String(bankRec.Status||"Active")!=="Active")throw new Error("Selected bank account is not active.");
      const invSh=societySheet_(session,"Invoice_Register").sh,billSh=societySheet_(session,"Bill Wise Details").sh;
      const invRaw=rawSheetValues_(invSh),invHeaders=invRaw.length?invRaw[0].map(h=>String(h).trim()):headerMap_(invSh),invIdCol=invHeaders.indexOf("InvoiceID"),invRowIndexByUpper={};
      if(invIdCol>=0){for(let r=1;r<invRaw.length;r++){const k=norm(invRaw[r][invIdCol]);if(k)invRowIndexByUpper[k]=r+1;}}
      const invoiceRows=sheetObjects_(invSh),existingBillRows=sheetObjects_(billSh);
      const receiptStatusByTxn={};
      existingReceipts.forEach(r=>{
        const t=norm(r.Transaction_ID);
        if(t)receiptStatusByTxn[t]=String(r.Receipt_Status||"").trim().toLowerCase();
      });
      const previouslyPaidByInvoice={};
      existingBillRows.forEach(row=>{
        if(isExcludedAllocationRow_(row))return;
        const t=norm(row.Transaction_ID);
        if(t&&Object.prototype.hasOwnProperty.call(receiptStatusByTxn,t)&&receiptStatusByTxn[t]!=="confirmed")return;
        const iid=norm(row.InvoiceID);
        if(!iid)return;
        const alloc=Math.max(0,fundMoney_(row.Allocated_Amount||0));
        previouslyPaidByInvoice[iid]=fundMoney_((previouslyPaidByInvoice[iid]||0)+alloc);
      });
      let totalAllocated=0;
      const toWrite=[],seenInvoiceIds={};
      allocations.forEach(a=>{
        const iid=cleanText_(a&&a.invoiceId,80);
        if(!iid)return;
        if(seenInvoiceIds[norm(iid)])throw new Error("Duplicate invoice allocation was supplied.");
        seenInvoiceIds[norm(iid)]=true;
        const inv=invoiceRows.find(x=>norm(x.InvoiceID)===norm(iid));
        if(!inv)throw new Error("Invoice not found: "+iid);
        if(norm(rowField_(inv,["PropertyID","Property_ID","Property ID"]))!==norm(verifiedPropertyId))throw new Error("Payment can only be allocated to invoices for the same property.");
        if(String(inv.Invoice_Status||"")==="Cancelled")throw new Error("Cancelled invoices cannot be allocated.");
        const invAmt=Math.max(0,fundMoney_(inv.Net_Charge_Amount||0));
        const prevPaid=Math.max(0,fundMoney_(previouslyPaidByInvoice[norm(inv.InvoiceID)]||0));
        const outBefore=Math.max(0,fundMoney_(invAmt-prevPaid));
        const reqAmt=fundMoney_(a.amount);
        if(!isFinite(reqAmt)||reqAmt<=0)throw new Error("Allocated amount must be greater than zero.");
        if(reqAmt>outBefore+0.005)throw new Error("Allocated amount exceeds remaining balance for invoice "+String(inv.Invoice_Number||inv.InvoiceID)+".");
        const allocAmt=Math.min(reqAmt,outBefore);
        const outAfter=Math.max(0,fundMoney_(outBefore-allocAmt));
        totalAllocated=fundMoney_(totalAllocated+allocAmt);
        toWrite.push({invoice:inv,invoiceAmount:invAmt,previouslyPaid:prevPaid,before:outBefore,amount:allocAmt,after:outAfter});
      });
      if(totalAllocated>amount+0.005)throw new Error("Total allocated amount cannot exceed Received Amount.");
      totalAllocated=Math.min(totalAllocated,amount);
      const remaining=Math.max(0,fundMoney_(amount-totalAllocated));
      const prop=cachedMasterSheetObjects_(ss,session.societyCode,"Property Master",false).find(x=>norm(rowField_(x,["PropertyID","Property_ID","Property ID"]))===norm(verifiedPropertyId));
      const owner=cachedMasterSheetObjects_(ss,session.societyCode,"Owner Master",false).find(x=>norm(rowField_(x,["OwnerID","Owner_ID","Owner ID"]))===norm(verifiedOwnerId));
      const flatNoVal=prop?(rowField_(prop,["Flat_No","Flat No.","Flat No"])||""):"";
      const ownerNameVal=owner?(rowField_(owner,["Owner_Name","Owner Name"])||""):"";
      const transactionId=nextUniqueTransactionId_(sh);
      const receiptNo=nextReceiptNumber_(sh,receivedDate);
      const remarks=cleanText_(body.remarks,300);
      const fileRef=cleanText_(body.fileReference,300);
      const now=new Date();
      writeOperation_(ledger,opId,"recordConfirmedPayment",transactionId,"STARTED",{});
      const receiptRecord={
        Transaction_ID:transactionId,
        Receipt_Number:receiptNo,
        Date_Of_Received:receivedDate,
        PropertyID:verifiedPropertyId,
        Ownership_ID:verifiedOwnershipId,
        OwnerID:verifiedOwnerId,
        "Flat No.":flatNoVal,
        Flat_No:flatNoVal,
        "Owner Name":ownerNameVal,
        Owner_Name:ownerNameVal,
        Received_Amount:amount,
        Received_Mode:mode,
        Received_Reference:ref,
        Bank_Account:bankId,
        Unallocated_Amount:remaining,
        Remarks:remarks,
        File_Reference:fileRef,
        Created_By:session.userId,
        Created_At:now,
        Receipt_Status:"Confirmed"
      };
      appendByHeaders_(sh,receiptRecord);
      const writtenAllocations=[];
      toWrite.forEach(x=>{
        const nextPaid=fundMoney_(x.previouslyPaid+x.amount);
        const rowIdx=invRowIndexByUpper[norm(x.invoice.InvoiceID)]||x.invoice.__row;
        if(rowIdx){
          updateRowWithHeaders_(invSh,invHeaders,rowIdx,{Paid_Amount:nextPaid,Outstanding_Amount:x.after,Invoice_Status:x.after<=0?"Paid":"Partially Paid"},["InvoiceID","Invoice_Number"],invRaw[rowIdx-1]);
        } else {
          const f=rowById_(invSh,"InvoiceID",x.invoice.InvoiceID);
          updateByHeaders_(invSh,f.row,{Paid_Amount:nextPaid,Outstanding_Amount:x.after,Invoice_Status:x.after<=0?"Paid":"Partially Paid"},["InvoiceID","Invoice_Number"]);
        }
        const allocation={
          Allocation_ID:"ALC-"+randomHex_(7),
          Transaction_ID:transactionId,
          InvoiceID:x.invoice.InvoiceID,
          PropertyID:rowField_(x.invoice,["PropertyID","Property_ID","Property ID"])||verifiedPropertyId,
          Ownership_ID:rowField_(x.invoice,["Ownership_ID","OwnershipID","Ownership ID"])||verifiedOwnershipId,
          OwnerID:rowField_(x.invoice,["OwnerID","Owner_ID","Owner ID"])||verifiedOwnerId,
          Invoice_Number:x.invoice.Invoice_Number,
          Invoice_Amount:x.invoiceAmount,
          Previously_Paid:x.previouslyPaid,
          Outstanding_Before:x.before,
          Allocated_Amount:x.amount,
          Outstanding_After:x.after,
          Allocation_Date:receivedDate,
          Remarks:remarks,
          Created_By:session.userId,
          Created_At:now
        };
        writtenAllocations.push(allocation);
      });
      if(writtenAllocations.length)appendBatchByHeaders_(billSh,writtenAllocations);
      updateByHeaders_(bankSh,bf.row,{Current_Balance:fundMoney_(Number(bankRec.Current_Balance||0)+amount)},["BankAccount_ID","Account_Number"]);
      const journalEntries=[{accountName:"Bank: "+String(bankRec.Bank_Name||bankRec.Account_Name||bankId),accountType:"Asset",debit:amount,credit:0,propertyId:verifiedPropertyId,ownershipId:verifiedOwnershipId,narration:"Receipt "+receiptNo}];
      if(totalAllocated>0)journalEntries.push({accountName:"Accounts Receivable",accountType:"Asset",debit:0,credit:totalAllocated,propertyId:verifiedPropertyId,ownershipId:verifiedOwnershipId,narration:"Allocation for receipt "+receiptNo});
      if(remaining>0)journalEntries.push({accountName:"Resident Advances",accountType:"Liability",debit:0,credit:remaining,propertyId:verifiedPropertyId,ownershipId:verifiedOwnershipId,narration:"Unallocated advance "+receiptNo});
      postJournalEntry_(ss,"Receipt",transactionId,receivedDate,journalEntries,session);
      const recordedBankName=String(bankRec.Bank_Name||bankRec.Account_Name||"");
      const enrichedReceipt=Object.assign({},receiptRecord,{Created_By_Name:session.fullName||"",Approved_By:session.userId,Approved_By_Name:session.fullName||"",Bank_Name:recordedBankName});
      const result={transactionId,receiptNo,bankAccount:bankId,bankName:recordedBankName,allocated:totalAllocated,unallocated:remaining,receipt:enrichedReceipt,allocationRows:writtenAllocations};
      writeOperation_(ledger,opId,"recordConfirmedPayment",transactionId,"DONE",result);
      clearFundBalanceCache_(session.societyCode);
      bumpDashboardCacheVersion_(session.societyCode);
      auditEvent_(session,"CREATE","Fund Inflow Register",transactionId,"Confirmed payment recorded; Amount="+amount+", Receipt="+receiptNo+", Allocated="+totalAllocated,"",receiptRecord);
      return json_({status:"success",data:result});
    }finally{lock.releaseLock();}
  } finally {
    exitRequestContext_();
  }
}
function normalizeExpenseStatus_(status){const raw=String(status==null?"":status).trim().toLowerCase().replace(/_/g," ").replace(/\s+/g," ");if(raw==="draft")return "Draft";if(raw==="pending approval")return "Pending Approval";if(raw==="approved")return "Approved";if(raw==="paid")return "Paid";if(raw==="cancelled"||raw==="canceled")return "Cancelled";return String(status||"").trim();}
function isEditableExpenseStatus_(status){const norm=normalizeExpenseStatus_(status);return norm==="Draft"||norm==="Pending Approval"||norm==="Approved";}
function normalizePermModuleKey_(m){return String(m==null?"":m).trim().toLowerCase().replace(/[_-]+/g," ").replace(/\s+/g," ");}
function hasExpenseEditPermission_(session,effectiveRole){const role=String(effectiveRole||(session&&session.role)||"").trim();if(!role||role.toLowerCase()==="resident")return false;const rows=rolePermissionRows_(session).filter(r=>String(r.Role||"").trim().toLowerCase()===role.toLowerCase());const explicit=rows.find(r=>normalizePermModuleKey_(r.Module_Name)==="expenses register")||rows.find(r=>normalizePermModuleKey_(r.Module_Name)==="expense register");if(explicit)return readRolePermissionFlag_(explicit,"Can_Edit");return rolePermission_(session,"Expenses","Can_Edit",role);}
function isValidCalendarYmd_(ymd){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd||"")))return false;const parts=String(ymd).split("-").map(Number);const dt=new Date(Date.UTC(parts[0],parts[1]-1,parts[2]));return dt.getUTCFullYear()===parts[0]&&dt.getUTCMonth()===(parts[1]-1)&&dt.getUTCDate()===parts[2];}
function createExpense_(session,body){enterRequestContext_();try{const vs=resolveViewSession_(session,body||{});requireRole_(vs,FINANCE_ROLES.expenseCreate);requirePermission_(vs,"Expenses","Can_Create",vs.role);const op=requireOperationId_(body),r=body.record||{},amount=Number(r.Payment_Amount);if(!isFinite(amount)||amount<=0)throw new Error("Expense amount must be greater than zero.");if(!cleanText_(r.Expense_Category,100)||!cleanText_(r.Payee_Name,120)||!cleanText_(r.Particulars,300))throw new Error("Expense category, payee and particulars are required.");if(["UPI","NEFT","IMPS","Cheque","Cash","Card"].indexOf(String(r.Payment_Mode))<0)throw new Error("Invalid expense payment mode.");const lock=LockService.getScriptLock();lock.waitLock(15000);try{const {ss,sh}=societySheet_(session,"Expense Register");if(!cachedMasterSheetObjects_(ss,session.societyCode,"Bank Account Master",false).some(b=>String(b.BankAccount_ID)===String(r.Bank_Account)&&String(b.Status||"Active")==="Active"))throw new Error("Select an active society bank account.");const ledger=operationLedger_(ss),prior=findOperation_(ledger,op);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});if(prior)throw new Error("A previous expense creation is incomplete; reconcile it before retrying.");const existingExpense=sheetObjects_(sh).find(x=>String(x.Payment_Reference||"")===String(r.Payment_Reference||"")&&String(x.Payee_Name||"").toLowerCase()===String(r.Payee_Name||"").toLowerCase()&&Number(x.Payment_Amount||0)===amount&&String(x.Expense_Status||"")!=="Cancelled"&&String(r.Payment_Reference||"")!=="N/A");if(existingExpense)throw new Error("An expense with the same payee, payment reference and amount already exists.");writeOperation_(ledger,op,"createExpense","","STARTED",{});const now=new Date(),autoApprove=String(vs.role||"").trim().toLowerCase()==="admin",initialStatus=autoApprove?"Approved":"Pending Approval",id="EXP-"+randomHex_(8).toUpperCase(),voucher="VOU-"+now.getFullYear()+"-"+String(Math.max(1,sh.getLastRow())).padStart(6,"0");const rec=Object.assign({},r,{Expense_ID:id,Voucher_No:voucher,Expense_Status:initialStatus,Created_By:session.userId,Created_At:now,Approved_By:autoApprove?session.userId:"",Approved_At:autoApprove?now:"",Cancelled_By:"",Cancelled_At:"",Cancellation_Reason:""});appendByHeaders_(sh,rec);writeOperation_(ledger,op,"createExpense",id,"DONE",{expenseId:id,voucherNo:voucher,expenseStatus:initialStatus});bumpDashboardCacheVersion_(session.societyCode);auditEvent_(session,"CREATE","Expense Register",id,"Voucher="+voucher+(autoApprove?" (Auto-approved by Admin)":""),"",rec);return json_({status:"success",data:{expenseId:id,voucherNo:voucher,expenseStatus:initialStatus,expense:rec}});}finally{lock.releaseLock();}}finally{exitRequestContext_();}}
function updateExpense_(session,body){
  enterRequestContext_();
  try{
    const vs=resolveViewSession_(session,body||{});
    if(vs.adminResidentPreview)throw new Error("Resident Preview Mode is read-only for Admin. Switch back to Admin view to perform actions.");
    if(String(vs.role||"").trim().toLowerCase()==="resident")throw new Error("Permission denied.");
    if(!hasExpenseEditPermission_(vs,vs.role))throw new Error("Permission denied by Role_Permission configuration.");
    const op=requireOperationId_(body);
    const input=(body&&body.record&&typeof body.record==="object")?body.record:{};
    const expenseId=cleanText_(body&&body.expenseId?body.expenseId:input.Expense_ID,100);
    if(!expenseId)throw new Error("Expense_ID is required.");
    if(Object.prototype.hasOwnProperty.call(input,"Expense_ID")&&cleanText_(input.Expense_ID,100)&&cleanText_(input.Expense_ID,100)!==expenseId){
      throw new Error("Expense_ID cannot be modified.");
    }
    const hasProp=(obj,k)=>Object.prototype.hasOwnProperty.call(obj,k);
    const lock=LockService.getScriptLock();
    lock.waitLock(15000);
    try{
      const {ss,sh}=societySheet_(session,"Expense Register");
      const ledger=operationLedger_(ss),prior=findOperation_(ledger,op);
      if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
      if(prior)throw new Error("A previous expense update is incomplete; reconcile it before retrying.");
      const f=rowById_(sh,"Expense_ID",expenseId);
      if(!f)throw new Error("Expense not found.");
      const r=objectFromRow_(f.headers,f.values);
      if(hasProp(input,"Voucher_No")&&cleanText_(input.Voucher_No,100)&&cleanText_(input.Voucher_No,100)!==String(r.Voucher_No||"").trim()){
        throw new Error("Voucher_No cannot be modified.");
      }
      const normStatus=normalizeExpenseStatus_(r.Expense_Status);
      if(normStatus==="Paid")throw new Error("Paid expenses cannot be edited directly. Use an authorized reversal or correction voucher.");
      if(normStatus==="Cancelled")throw new Error("Cancelled expenses cannot be edited.");
      if(!isEditableExpenseStatus_(normStatus))throw new Error("Expenses with status \""+String(r.Expense_Status||"")+"\" cannot be edited.");
      const rawDate=hasProp(input,"Payment_Date")?String(input.Payment_Date==null?"":input.Payment_Date).trim():fundDateKey_(r.Payment_Date);
      let paymentDate="";
      if(rawDate){
        paymentDate=fundDateKey_(rawDate);
        if(!isValidCalendarYmd_(paymentDate))throw new Error("Payment Date must be a valid YYYY-MM-DD date.");
      }
      const category=cleanText_(hasProp(input,"Expense_Category")?input.Expense_Category:r.Expense_Category,100);
      const subcategory=cleanText_(hasProp(input,"Expense_Subcategory")?input.Expense_Subcategory:r.Expense_Subcategory,100);
      const payee=cleanText_(hasProp(input,"Payee_Name")?input.Payee_Name:r.Payee_Name,120);
      const particulars=cleanText_(hasProp(input,"Particulars")?input.Particulars:r.Particulars,300);
      const amountRaw=hasProp(input,"Payment_Amount")?Number(input.Payment_Amount):Number(r.Payment_Amount||0);
      const amount=Math.round(amountRaw*100)/100;
      const mode=cleanText_(hasProp(input,"Payment_Mode")?input.Payment_Mode:r.Payment_Mode,40);
      const rawRef=cleanText_(hasProp(input,"Payment_Reference")?input.Payment_Reference:r.Payment_Reference,120);
      const paymentReference=rawRef||"N/A";
      const bankAccount=cleanText_(hasProp(input,"Bank_Account")?input.Bank_Account:r.Bank_Account,100);
      const rawProp=cleanText_(hasProp(input,"PropertyID")?input.PropertyID:r.PropertyID,100);
      const propertyId=(!rawProp||rawProp.toLowerCase()==="common")?"Common":rawProp;
      const remarks=cleanText_(hasProp(input,"Remarks")?input.Remarks:r.Remarks,400);
      const fileRef=cleanText_(hasProp(input,"File_Reference")?input.File_Reference:r.File_Reference,300);
      if(!category||!payee||!particulars)throw new Error("Expense category, payee and particulars are required.");
      if(!isFinite(amount)||amount<=0)throw new Error("Payment Amount must be greater than zero.");
      if(["UPI","NEFT","IMPS","Cheque","Cash","Card"].indexOf(mode)<0)throw new Error("Invalid expense payment mode.");
      let canonicalCategory=category;
      const categories=cachedMasterSheetObjects_(ss,session.societyCode,"Expense Category Master",false);
      if(categories.length){
        const matchedCat=categories.filter(c=>String(c.Category_Name||"").trim().toLowerCase()===category.toLowerCase());
        if(!matchedCat.length)throw new Error("Expense Category must be selected from Expense Category Master.");
        const activeCat=matchedCat.find(c=>String(c.Status||"Active").trim().toLowerCase()!=="inactive");
        if(!activeCat)throw new Error("Selected Expense Category is inactive.");
        canonicalCategory=String(activeCat.Category_Name||category).trim();
      }
      if(mode!=="Cash"&&!bankAccount)throw new Error("Select an active society bank account.");
      if(bankAccount){
        const banks=cachedMasterSheetObjects_(ss,session.societyCode,"Bank Account Master",false);
        if(!banks.some(b=>String(b.BankAccount_ID||"").trim()===bankAccount&&String(b.Status||"Active").trim().toLowerCase()==="active")){
          throw new Error("Select an active society bank account.");
        }
      }
      let canonicalPropertyId=propertyId;
      if(propertyId!=="Common"){
        const props=cachedMasterSheetObjects_(ss,session.societyCode,"Property Master",false);
        const matchedProp=props.find(p=>String(p.PropertyID||"").trim().toLowerCase()===propertyId.toLowerCase()&&String(p.Property_Status||"Active").trim().toLowerCase()!=="inactive");
        if(!matchedProp){
          throw new Error("Selected PropertyID does not exist or is inactive.");
        }
        canonicalPropertyId=String(matchedProp.PropertyID||propertyId).trim();
      }
      if(paymentReference.toUpperCase()!=="N/A"){
        const dup=sheetObjects_(sh).find(x=>String(x.Expense_ID||"").trim()!==expenseId&&normalizeExpenseStatus_(x.Expense_Status)!=="Cancelled"&&String(x.Payment_Reference||"").trim().toLowerCase()===paymentReference.toLowerCase()&&String(x.Payee_Name||"").trim().toLowerCase()===payee.toLowerCase()&&Math.round(fundMoney_(x.Payment_Amount)*100)===Math.round(amount*100));
        if(dup)throw new Error("An expense with the same payee, payment reference and amount already exists.");
      }
      const patch={
        Payment_Date:paymentDate,
        Expense_Category:canonicalCategory,
        Expense_Subcategory:subcategory,
        Payee_Name:payee,
        Particulars:particulars,
        Payment_Amount:amount,
        Payment_Mode:mode,
        Payment_Reference:paymentReference,
        Bank_Account:bankAccount,
        PropertyID:canonicalPropertyId,
        Remarks:remarks,
        File_Reference:fileRef
      };
      const oldNormalized={
        Payment_Date:fundDateKey_(r.Payment_Date),
        Expense_Category:String(r.Expense_Category||"").trim(),
        Expense_Subcategory:String(r.Expense_Subcategory||"").trim(),
        Payee_Name:String(r.Payee_Name||"").trim(),
        Particulars:String(r.Particulars||"").trim(),
        Payment_Amount:Math.round(fundMoney_(r.Payment_Amount)*100)/100,
        Payment_Mode:String(r.Payment_Mode||"").trim(),
        Payment_Reference:String(r.Payment_Reference||"").trim()||"N/A",
        Bank_Account:String(r.Bank_Account||"").trim(),
        PropertyID:(!String(r.PropertyID||"").trim()||String(r.PropertyID||"").trim().toLowerCase()==="common")?"Common":String(r.PropertyID||"").trim(),
        Remarks:String(r.Remarks||"").trim(),
        File_Reference:String(r.File_Reference||"").trim()
      };
      const editableKeys=Object.keys(patch),changedFields=[],oldDiff={},newDiff={};
      editableKeys.forEach(k=>{
        const isDiff=k==="Payment_Amount"?Math.round(Number(oldNormalized[k]||0)*100)!==Math.round(Number(patch[k]||0)*100):String(oldNormalized[k]||"")!==String(patch[k]||"");
        if(isDiff){changedFields.push(k);oldDiff[k]=oldNormalized[k];newDiff[k]=patch[k];}
      });
      if(!changedFields.length)throw new Error("No changes detected in this expense record.");
      writeOperation_(ledger,op,"updateExpense",expenseId,"STARTED",{});
      const immutableFields=["Expense_ID","Voucher_No","Expense_Status","Created_By","Created_At","Approved_By","Approved_At","Cancelled_By","Cancelled_At","Cancellation_Reason"];
      updateByHeaders_(sh,f.row,patch,immutableFields);
      const updatedExpense=Object.assign({},r,patch);
      const result={expenseId,voucherNo:String(r.Voucher_No||""),changedFields,expense:updatedExpense};
      writeOperation_(ledger,op,"updateExpense",expenseId,"DONE",result);
      clearFundBalanceCache_(session.societyCode);
      bumpDashboardCacheVersion_(session.societyCode);
      auditEvent_(
        session,
        "UPDATE",
        "Expense Register",
        expenseId,
        "Expense updated ("+String(r.Voucher_No||expenseId)+"); fields="+changedFields.join(", "),
        Object.assign({Voucher_No:r.Voucher_No||""},oldDiff),
        Object.assign({Voucher_No:r.Voucher_No||""},newDiff)
      );
      return json_({status:"success",data:result});
    }finally{lock.releaseLock();}
  }finally{exitRequestContext_();}
}
function approveExpense_(session,body){const vs=resolveViewSession_(session,body||{});requireRole_(vs,FINANCE_ROLES.expenseApprove);requirePermission_(vs,"Expenses","Can_Approve",vs.role);return updateExpenseStatus_(session,body,"Approved");}
function markExpensePaid_(session,body){const vs=resolveViewSession_(session,body||{});requireRole_(vs,FINANCE_ROLES.expensePay);requirePermission_(vs,"Expenses","Can_Edit",vs.role);return updateExpenseStatus_(session,body,"Paid");}
function cancelExpense_(session,body){enterRequestContext_();try{const vs=resolveViewSession_(session,body||{});requireRole_(vs,FINANCE_ROLES.expenseApprove);requirePermission_(vs,"Expenses","Can_Delete",vs.role);const reason=cleanText_(body.reason,300);if(!reason)throw new Error("Cancellation reason is required.");const op=requireOperationId_(body),lock=LockService.getScriptLock();lock.waitLock(15000);try{const {ss,sh}=societySheet_(session,"Expense Register"),ledger=operationLedger_(ss),prior=findOperation_(ledger,op);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true});if(prior)throw new Error("A previous expense operation is incomplete; reconcile it before retrying.");const priorCancel=findOperationByActionRecord_(ledger,"cancelExpense",body.expenseId);if(priorCancel){if(priorCancel.status==="DONE")return json_({status:"success",duplicate:true});throw new Error("A previous cancellation for this expense is incomplete; reconcile it before retrying.");}const f=rowById_(sh,"Expense_ID",body.expenseId);if(!f)throw new Error("Expense not found.");const r=objectFromRow_(f.headers,f.values);if(r.Expense_Status==="Paid")throw new Error("Paid expenses cannot be cancelled. Use a reversal entry.");writeOperation_(ledger,op,"cancelExpense",body.expenseId,"STARTED",{});updateByHeaders_(sh,f.row,{Expense_Status:"Cancelled",Cancelled_By:session.userId,Cancelled_At:new Date(),Cancellation_Reason:reason},["Expense_ID","Voucher_No"]);writeOperation_(ledger,op,"cancelExpense",body.expenseId,"DONE",{expenseId:body.expenseId});clearFundBalanceCache_(session.societyCode);auditEvent_(session,"CANCEL","Expense Register",body.expenseId,reason,r,{Expense_Status:"Cancelled"});return json_({status:"success"});}finally{lock.releaseLock();}}finally{exitRequestContext_();}}
function updateExpenseStatus_(session,body,status){enterRequestContext_();try{const op=requireOperationId_(body),lock=LockService.getScriptLock();lock.waitLock(15000);try{const {ss,sh}=societySheet_(session,"Expense Register"),ledger=operationLedger_(ss),prior=findOperation_(ledger,op);if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true});if(prior)throw new Error("A previous expense operation is incomplete; reconcile it before retrying.");const priorExpense=findOperationByActionRecord_(ledger,"expensePaid",body.expenseId);if(status==="Paid"&&priorExpense){if(priorExpense.status==="DONE")return json_({status:"success",duplicate:true});throw new Error("A previous payment for this expense is incomplete; reconcile it before retrying.");}const f=rowById_(sh,"Expense_ID",body.expenseId);if(!f)throw new Error("Expense not found.");const r=objectFromRow_(f.headers,f.values);if(status==="Approved"&&r.Expense_Status!=="Pending Approval")throw new Error("Only pending expenses can be approved.");if(status==="Paid"&&String(r.Expense_Status)!=="Approved")throw new Error("Expense must be approved before it can be marked Paid.");if(status==="Paid"){const bankSh=societySheet_(session,"Bank Account Master").sh,bf=rowById_(bankSh,"BankAccount_ID",r.Bank_Account);if(!bf)throw new Error("Bank account not found.");const bank=objectFromRow_(bf.headers,bf.values),amount=Number(r.Payment_Amount||0),balance=Number(bank.Current_Balance||0);if(amount<=0||balance<amount)throw new Error("Insufficient bank balance or invalid expense amount.");writeOperation_(ledger,op,"expensePaid",body.expenseId,"STARTED",{});updateByHeaders_(bankSh,bf.row,{Current_Balance:balance-amount},["BankAccount_ID","Account_Number"]);const bankName=String(bank.Bank_Name||bank.Account_Name||r.Bank_Account);postJournalEntry_(ss,"Expense",body.expenseId,new Date(),[{accountName:"Expense: "+String(r.Expense_Category),accountType:"Expense",debit:amount,credit:0,narration:"Voucher "+String(r.Voucher_No||body.expenseId)},{accountName:"Bank: "+bankName,accountType:"Asset",debit:0,credit:amount,narration:"Voucher "+String(r.Voucher_No||body.expenseId)}],session);}
    if(status!=="Paid")writeOperation_(ledger,op,"expense"+status,body.expenseId,"STARTED",{});
    updateByHeaders_(sh,f.row,status==="Approved"?{Expense_Status:status,Approved_By:session.userId,Approved_At:new Date()}:{Expense_Status:"Paid",Approved_By:session.userId,Approved_At:r.Approved_At||new Date(),Payment_Date:r.Payment_Date||new Date()},["Expense_ID","Voucher_No"]);writeOperation_(ledger,op,"expense"+status,body.expenseId,"DONE",{expenseId:body.expenseId,status});clearFundBalanceCache_(session.societyCode);auditEvent_(session,status==="Paid"?"APPROVE":"UPDATE","Expense Register",body.expenseId,status,r,{Expense_Status:status,Payment_Date:status==="Paid"?(r.Payment_Date||new Date()):r.Payment_Date});return json_({status:"success"});}finally{lock.releaseLock();}}finally{exitRequestContext_();}}

function societyDriveInfo_(code){
  const master=SpreadsheetApp.openById(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
  const sh=master.getSheetByName("Society Master");if(!sh)throw new Error("Missing Central Master tab: Society Master");
  const headers=headerMap_(sh),col=headers.indexOf("Society_Code")+1;if(!col)throw new Error("Missing required column: Society_Code");
  const last=sh.getLastRow();if(last<2)throw new Error("Society not found or inactive.");
  const hits=sh.getRange(2,col,last-1,1).createTextFinder(String(code)).matchCase(false).matchEntireCell(true).findAll();
  if(hits.length!==1)throw new Error("Society not found or duplicated.");
  const info=objectFromRow_(headers,sh.getRange(hits[0].getRow(),1,1,headers.length).getValues()[0]);
  if(String(info.Society_Status||"").trim().toLowerCase()!=="active")throw new Error("Society is inactive.");
  return info;
}

function createPrivateSocietyFolder_(session){
  const cache=CacheService.getScriptCache(),key="DRIVE_FOLDER_"+sha256_(String(session.societyCode));
  const cachedId=cache.get(key);
  if(cachedId){try{const cached=DriveApp.getFolderById(cachedId);if(cached.getSharingAccess()===DriveApp.Access.PRIVATE)return cached;}catch(e){}cache.remove(key);}
  const info=societyDriveInfo_(session.societyCode);
  const rootId=String(info.Drive_Folder_ID||info.Drive_FolderID||info["Drive Folder ID"]||"");
  const root=rootId?DriveApp.getFolderById(rootId):DriveApp.getFolderById(getConfigValue_("DEFAULT_DRIVE_FOLDER_ID"));
  if(root.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Society Drive root folder must be private.");
  const name="Society_"+session.societyCode,iterator=root.getFoldersByName(name);
  const sub=iterator.hasNext()?iterator.next():root.createFolder(name);
  if(sub.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Society private document folder must not be shared.");
  cache.put(key,sub.getId(),21600);return sub;
}
function ensureSocietySubfolder_(session, societyFolder, subfolderName){
  const cache=CacheService.getScriptCache(),key="DRIVE_SUBFOLDER_"+sha256_(String(session.societyCode)+"|"+String(subfolderName));
  const cachedId=cache.get(key);
  if(cachedId){try{const cached=DriveApp.getFolderById(cachedId);if(cached.getSharingAccess()===DriveApp.Access.PRIVATE)return cached;}catch(e){}cache.remove(key);}
  const iterator=societyFolder.getFoldersByName(subfolderName);
  const sub=iterator.hasNext()?iterator.next():societyFolder.createFolder(subfolderName);
  if(sub.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Society document subfolder must not be shared.");
  cache.put(key,sub.getId(),21600);
  return sub;
}
function ensurePaymentReceiptFolder_(session){
  const code=String(session&&session.societyCode||"").trim();
  if(!code)throw new Error("Society code is required.");
  const cache=CacheService.getScriptCache(),key="DRIVE_PAYMENTS_FOLDER_"+sha256_(code);
  const cachedId=cache.get(key);
  if(cachedId){try{const cached=DriveApp.getFolderById(cachedId);if(cached.getSharingAccess()===DriveApp.Access.PRIVATE)return cached;}catch(e){}cache.remove(key);}
  const info=societyDriveInfo_(code);
  const rootId=String(info.Drive_Folder_ID||info.Drive_FolderID||info["Drive Folder ID"]||"");
  const root=rootId?DriveApp.getFolderById(rootId):DriveApp.getFolderById(getConfigValue_("DEFAULT_DRIVE_FOLDER_ID"));
  if(root.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Society Drive root folder must be private.");
  let docsRoot=root;
  if(String(root.getName()||"").trim()!=="Society_Documents"){
    const docsIt=root.getFoldersByName("Society_Documents");
    docsRoot=docsIt.hasNext()?docsIt.next():root.createFolder("Society_Documents");
    if(docsRoot.getSharingAccess()!==DriveApp.Access.PRIVATE)docsRoot.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
  }
  const socIt=docsRoot.getFoldersByName(code);
  const socFolder=socIt.hasNext()?socIt.next():docsRoot.createFolder(code);
  if(socFolder.getSharingAccess()!==DriveApp.Access.PRIVATE)socFolder.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
  const receiptsIt=socFolder.getFoldersByName("03_Payment_Receipts");
  const receiptsFolder=receiptsIt.hasNext()?receiptsIt.next():socFolder.createFolder("03_Payment_Receipts");
  if(receiptsFolder.getSharingAccess()!==DriveApp.Access.PRIVATE)receiptsFolder.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
  cache.put(key,receiptsFolder.getId(),21600);
  return receiptsFolder;
}
function buildPaymentProofFileName_(session,mime,origName,proofFlow,receiptNumber,paymentDate,folder){
  const societyCode=String(session&&session.societyCode||"").trim().replace(/[^A-Za-z0-9_-]/g,"");
  const ext=mime==="application/pdf"?"pdf":mime==="image/png"?"png":mime==="image/webp"?"webp":(/\.jpeg$/i.test(String(origName||""))?"jpeg":"jpg");
  const uniqueId=randomHex_(6).toUpperCase();
  const cleanFlow=String(proofFlow||"").trim().toLowerCase();
  const cleanReceipt=String(receiptNumber||"").trim().replace(/[^A-Za-z0-9\-]/g,"_").replace(/_+/g,"_").replace(/^_+|_+$/g,"");
  let base="";
  if(cleanFlow==="record_payment"||(cleanFlow!=="society_payment"&&cleanReceipt)){
    base="RP_"+societyCode+"_"+(cleanReceipt||"RECEIPT")+"_"+uniqueId;
  }else{
    let dateStr="";
    const rawDate=String(paymentDate||"").trim();
    if(/^\d{4}-\d{2}-\d{2}$/.test(rawDate)){
      dateStr=rawDate;
    }else{
      const parsed=rawDate?new Date(rawDate):new Date();
      const dt=isNaN(parsed.getTime())?new Date():parsed;
      dateStr=typeof Utilities!=="undefined"&&typeof Session!=="undefined"&&Utilities.formatDate
        ? Utilities.formatDate(dt,Session.getScriptTimeZone(),"yyyy-MM-dd")
        : dt.toISOString().slice(0,10);
    }
    base="SP_"+societyCode+"_"+dateStr+"_"+uniqueId;
  }
  let candidate=base+"."+ext;
  if(folder&&typeof folder.getFilesByName==="function"){
    try{
      if(folder.getFilesByName(candidate).hasNext()){
        candidate=base+"_"+randomHex_(4).toUpperCase()+"."+ext;
      }
    }catch(e){}
  }
  return candidate;
}
function uploadPrivateFile_(session,body){
  const op=requireOperationId_(body),name=cleanText_(body.fileName,120),mime=String(body.mimeType||""),encoded=String(body.base64||"").replace(/^data:[^;]+;base64,/i,"");
  if(!name)throw new Error("File name is required.");
  if(["application/pdf","image/jpeg","image/png","image/webp"].indexOf(mime)<0)throw new Error("Only PDF, JPG, JPEG, PNG and WEBP files are accepted.");
  const category=cleanText_(body.category,40),lower=category.toLowerCase(),propertyId=cleanText_(body.propertyId,80),ownerId=cleanText_(body.ownerId,80);
  const isPaymentProof=lower==="payment proof";
  const maxBytes=isPaymentProof?512*1024:5*1024*1024;
  const maxEncodedLen=isPaymentProof?760000:7*1024*1024;
  const maxSizeError=isPaymentProof?"Payment proof attachment must not exceed 0.5 MB (512 KB).":"Maximum upload size is 5 MB.";
  if(encoded.length>maxEncodedLen)throw new Error(maxSizeError);
  const bytes=Utilities.base64Decode(encoded);if(!bytes.length||bytes.length>maxBytes)throw new Error(maxSizeError);
  const relatedModule=cleanText_(body.relatedModule,60),relatedRecordId=cleanText_(body.relatedRecordId,100);
  const categoryRoles={
    "owner document":["Admin","Resident"],"ownership document":["Admin","Resident"],"property document":["Admin"],
    "expense voucher":["Admin","Accountant"],"gallery photo":["Admin","Committee"],
    "notice attachment":["Admin","Committee"],"activity request attachment":["Admin","Committee","Resident"],
    "payment proof":["Admin","Accountant","Resident"],"invoice pdf":["Admin","Accountant"],
    "kyc":["Admin"],"bank statement":["Admin"]
  };
  if(!categoryRoles[lower])throw new Error("Unsupported document category.");
  const viewSession=resolveViewSession_(session,body||{});
  if(viewSession.adminResidentPreview)throw new Error("Resident Preview Mode is read-only for Admin. Switch back to Admin view to perform actions.");
  const residentPreview=Boolean(body.viewAsResident)&&["Committee","Accountant"].includes(session.role);
  const previewAllowedCategories=["payment proof","activity request attachment","owner document","ownership document"];
  const allowExpenseVoucherUpload=lower==="expense voucher"&&!residentPreview&&String(viewSession.role||"").trim().toLowerCase()!=="resident"&&(hasExpenseEditPermission_(viewSession,viewSession.role)||rolePermission_(viewSession,"Expenses","Can_Create",viewSession.role));
  if(categoryRoles[lower].indexOf(viewSession.role)<0&&!allowExpenseVoucherUpload&&!(residentPreview&&previewAllowedCategories.includes(lower)))throw new Error("Permission denied for this document category.");
  if(residentPreview){if(!session.propertyId||!session.ownershipId||String(propertyId)!==String(session.propertyId))throw new Error("Resident preview document access is restricted to your linked property and ownership.");if(lower==="payment proof")requirePermission_(session,"Pay Now","Can_Create","Resident");if(lower==="activity request attachment")requirePermission_(session,"Activity Requests","Can_Create","Resident");}
  if(propertyId&&!rowById_(societySheet_(session,"Property Master").sh,"PropertyID",propertyId))throw new Error("Selected property does not exist in this society.");
  if(ownerId&&!rowById_(societySheet_(session,"Owner Master").sh,"OwnerID",ownerId))throw new Error("Selected owner does not exist in this society.");
  if(viewSession.role==="Resident"||residentPreview)assertPropertyAccess_(residentPreview?Object.assign({},session,{role:"Resident"}):viewSession,propertyId);
  const linkMap={
    "owner document":{module:"ownershipHistory",sheet:"Ownership History",id:"Ownership_ID",fields:["Owner_Document","Owner_Document_File_ID"]},
    "ownership document":{module:"ownershipHistory",sheet:"Ownership History",id:"Ownership_ID",fields:["Owner_Document","Owner_Document_File_ID"]},
    "property document":{module:"properties",sheet:"Property Master",id:"PropertyID",fields:["Property_Document","Document_File_ID"]},
    "expense voucher":{module:"expenses",sheet:"Expense Register",id:"Expense_ID",fields:["Supporting_Document","File_Reference","Voucher_File_ID"]},
    "gallery photo":{module:"gallery",sheet:"Gallery Master",id:"Gallery_ID",fields:["Photo_File_Reference","Photo_File_ID","Image_File_ID","File_Reference"]},
    "notice attachment":{module:"notices",sheet:"Notice Master",id:"Notice_ID",fields:["Attachment_File_ID","File_Reference","Attachment"]},
    "activity request attachment":{module:"activityRequests",sheet:"Activity Request Register",id:"Request_ID",fields:["Attachment","Attachment_File_ID"]},
    "payment proof":{module:"receipts",sheet:"Fund Inflow Register",id:"Transaction_ID",fields:["File_Reference","Payment_Proof_File_ID"]},
    "invoice pdf":{module:"invoices",sheet:"Invoice_Register",id:"InvoiceID",fields:["File_Reference","Invoice_PDF_File_ID"]}
  };
  let relatedTarget=null,relatedRecord=null,targetField="",resolvedPropertyId=propertyId,resolvedOwnerId=ownerId;
  if((session.role==="Resident"||residentPreview)&&["owner document","ownership document"].includes(lower)){
    if(relatedModule!=="ownershipHistory"||!relatedRecordId)throw new Error("Ownership document uploads must be linked to your active Ownership History record.");
  }
  if(relatedModule||relatedRecordId){
    const cfg=linkMap[lower];
    if(!cfg||cfg.module!==relatedModule||!relatedRecordId)throw new Error("The selected module does not match this document category.");
    const target=societySheet_(session,cfg.sheet),found=rowById_(target.sh,cfg.id,relatedRecordId);
    if(!found)throw new Error("Related record was not found.");
    relatedTarget={cfg,sh:target.sh};relatedRecord=objectFromRow_(found.headers,found.values);
    if(relatedRecord.PropertyID)assertPropertyAccess_(residentPreview?Object.assign({},session,{role:"Resident"}):session,relatedRecord.PropertyID);
    if((session.role==="Resident"||residentPreview)&&["owner document","ownership document"].includes(lower)){
      const resSess=residentPreview?residentViewSession_(session,true):session;
      const norm=v=>String(v==null?"":v).trim().toUpperCase();
      if(norm(relatedRecord.Ownership_ID)!==norm(resSess.ownershipId)||norm(relatedRecord.PropertyID)!==norm(resSess.propertyId)||!["CURRENT","ACTIVE"].includes(norm(relatedRecord.Ownership_Status)))throw new Error("You may upload documents only for your own active ownership record.");
    }
    if((session.role==="Resident"||residentPreview)&&lower==="activity request attachment"&&String(relatedRecord.Requested_By)!==String(session.userId))throw new Error("You may attach files only to your own activity requests.");
    if(residentPreview&&lower==="payment proof"){if(String(relatedRecord.Created_By||"")!==String(session.userId))throw new Error("Resident preview may upload proof only to a payment submitted by your account.");assertOwnership_(Object.assign({},session,{role:"Resident"}),relatedRecord.PropertyID,relatedRecord.Ownership_ID,relatedRecord.OwnerID);}
    if(propertyId&&relatedRecord.PropertyID&&String(propertyId)!==String(relatedRecord.PropertyID))throw new Error("Document property does not match the related record.");
    if(ownerId&&relatedRecord.OwnerID&&String(ownerId)!==String(relatedRecord.OwnerID))throw new Error("Document owner does not match the related ownership record.");
    resolvedPropertyId=resolvedPropertyId||String(relatedRecord.PropertyID||"");
    resolvedOwnerId=resolvedOwnerId||String(relatedRecord.OwnerID||"");
    targetField=cfg.fields.find(f=>found.headers.indexOf(f)>=0);
    if(!targetField)throw new Error("The related sheet has no document reference column. Add one of: "+cfg.fields.join(", "));
  }

  // Critical section 1: reserve the idempotency key. Do not keep the global
  // Apps Script lock while calling Drive (which can take several seconds).
  const lock=LockService.getScriptLock();let ss,ledger;
  lock.waitLock(5000);
  try{
    ss=SpreadsheetApp.openById(session.databaseId);ledger=operationLedger_(ss);
    const prior=findOperation_(ledger,op);
    if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
    if(prior&&prior.status!=="FAILED")throw new Error("A previous file upload is in progress or incomplete; check File Registry before retrying.");
    writeOperation_(ledger,op,"uploadPrivateFile","","STARTED",{});
  }finally{lock.releaseLock();}

  // Slow I/O outside the global lock: society folder lookup (cached), Drive file
  // creation and privacy enforcement can now run concurrently for other users.
  let file=null,reg=null,linked=false,committed=false;
  try{
    const folder=isPaymentProof?ensurePaymentReceiptFolder_(session):createPrivateSocietyFolder_(session);
    const safeName=name.replace(/[^\w.\-]/g,"_");
    const finalFileName=isPaymentProof
      ? buildPaymentProofFileName_(
          session,
          mime,
          safeName,
          cleanText_(body.proofFlow,40),
          cleanText_(body.receiptNumber,80)||(relatedRecord&&relatedRecord.Receipt_Number?String(relatedRecord.Receipt_Number):""),
          cleanText_(body.paymentDate,40)||(relatedRecord&&relatedRecord.Date_Of_Received?String(relatedRecord.Date_Of_Received):""),
          folder
        )
      : (session.societyCode+"_"+Date.now()+"_"+safeName);
    const blob=Utilities.newBlob(bytes,mime,finalFileName);
    file=folder.createFile(blob);
    file.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);

    // Critical section 2: atomically register/link the file and finish its operation.
    lock.waitLock(5000);
    try{
      reg=ss.getSheetByName("_File Registry");
      if(!reg){reg=ss.insertSheet("_File Registry");reg.getRange(1,1,1,10).setValues([["File_ID","PropertyID","OwnerID","Category","Uploaded_By","Created_At","Related_Module","Related_Record_ID","File_Name","Mime_Type"]]);reg.hideSheet();}
      ensureHeaders_(reg,["File_ID","PropertyID","OwnerID","Category","Uploaded_By","Created_At","Related_Module","Related_Record_ID","File_Name","Mime_Type"]);
      appendByHeaders_(reg,{File_ID:file.getId(),PropertyID:resolvedPropertyId,OwnerID:resolvedOwnerId,Category:category,Uploaded_By:session.userId,Created_At:new Date(),Related_Module:relatedModule,Related_Record_ID:relatedRecordId,File_Name:file.getName(),Mime_Type:mime});
      if(relatedTarget&&relatedRecord){
        const found=rowById_(relatedTarget.sh,relatedTarget.cfg.id,relatedRecordId);
        if(!found)throw new Error("Related record was removed before the upload completed.");
        const patch={};patch[targetField]=file.getId();
        updateByHeaders_(relatedTarget.sh,found.row,patch,[relatedTarget.cfg.id,"Created_By","Created_At"]);
        linked=true;
      }
      const data={fileId:file.getId(),fileName:file.getName(),mimeType:mime,linked};
      writeOperation_(ledger,op,"uploadPrivateFile",file.getId(),"DONE",data);
      committed=true;
    }finally{lock.releaseLock();}
  }catch(uploadError){
    // Best-effort rollback: do not leave a visible registry reference to an
    // uncommitted file. FAILED operations may be safely retried with the same ID.
    if(!committed){
      try{lock.waitLock(5000);try{
        if(linked&&relatedTarget&&relatedRecord){const found=rowById_(relatedTarget.sh,relatedTarget.cfg.id,relatedRecordId);if(found&&String(found.values[found.headers.indexOf(targetField)]||"")===String(file&&file.getId()||"")){const restore={};restore[targetField]=relatedRecord[targetField]||"";updateByHeaders_(relatedTarget.sh,found.row,restore,[relatedTarget.cfg.id,"Created_By","Created_At"]);}}
        if(reg&&file){const rf=rowById_(reg,"File_ID",file.getId());if(rf)reg.deleteRow(rf.row);}
        writeOperation_(ledger,op,"uploadPrivateFile",file?file.getId():"","FAILED",{message:String(uploadError&&uploadError.message||uploadError).slice(0,200)});
      }finally{lock.releaseLock();}}catch(cleanupError){Logger.log("Upload rollback warning: "+cleanupError);}
      if(file){try{file.setTrashed(true);}catch(trashError){Logger.log("Upload cleanup warning: "+trashError);}}
    }
    throw uploadError;
  }
  if(linked)auditEvent_(session,"UPDATE",relatedTarget.cfg.sheet,relatedRecordId,"Private document linked: "+category,relatedRecord,{[targetField]:file.getId()});
  bumpDashboardCacheVersion_(session.societyCode);
  auditEvent_(session,"CREATE","Drive",file.getId(),"Category="+category,"",{fileId:file.getId(),fileName:file.getName(),propertyId:resolvedPropertyId,ownerId:resolvedOwnerId,relatedModule,relatedRecordId,linked});
  return json_({status:"success",data:{fileId:file.getId(),fileName:file.getName(),mimeType:mime,linked}});
}
function getPrivateFile_(session,body){const viewSession=resolveViewSession_(session,body||{});const fileId=cleanText_(body.fileId,200);if(!fileId)throw new Error("File ID is required.");const ss=SpreadsheetApp.openById(session.databaseId),reg=ss.getSheetByName("_File Registry");if(!reg)throw new Error("File registry is not available.");const registered=sheetObjects_(reg).find(r=>String(r.File_ID)===fileId);if(!registered)throw new Error("File is not registered to this society.");const category=String(registered.Category||"").trim().toLowerCase(),residentPreview=viewSession.role==="Resident"&&viewSession.isPreview;if(viewSession.role==="Resident"){const residentSession=viewSession;const societyWide=["notice attachment","gallery photo"].includes(category);if(!societyWide||String(registered.PropertyID||"").trim())assertPropertyAccess_(residentSession,registered.PropertyID);if(body.propertyId&&String(registered.PropertyID||"").trim()&&String(body.propertyId).trim().toUpperCase()!==String(registered.PropertyID).trim().toUpperCase())throw new Error("File property access denied.");if(["bank statement","expense voucher","kyc"].includes(category))throw new Error("This document category is not available in Resident View.");if(!residentCanAccessLinkedFile_(residentSession,registered))throw new Error("This document is not available to your account or its linked record is not visible.");}else if(viewSession.role==="Committee"&&["kyc","owner document","ownership document","bank statement"].includes(category)){throw new Error("This document category is restricted to Admin.");}else if(viewSession.role==="Accountant"&&["kyc","owner document","ownership document"].includes(category)){throw new Error("This document category is restricted to Admin.");}const file=DriveApp.getFileById(fileId);if(file.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Public/shared Drive files are not served by this API.");let allowed=false;const societyCodeStr=String(session.societyCode||"").trim();let level=[file.getParents()];for(let depth=0;depth<5&&level.length;depth++){const next=[];level.forEach(it=>{while(it.hasNext()){const folder=it.next();const fname=folder.getName();if(fname==="Society_"+societyCodeStr){allowed=true;}else if(fname===societyCodeStr){const gp=folder.getParents();while(gp.hasNext()){if(gp.next().getName()==="Society_Documents")allowed=true;}}next.push(folder.getParents());}});level=next;}if(!allowed)throw new Error("File does not belong to this society folder.");const blob=file.getBlob();if(blob.getBytes().length>5*1024*1024)throw new Error("File too large for inline preview; use an authorized Drive workflow.");return json_({status:"success",data:{fileName:file.getName(),mimeType:blob.getContentType(),base64:Utilities.base64Encode(blob.getBytes())}});}
function createSocietyBackup_(session,body){
  requireRole_(session,["Admin"]);const op=requireOperationId_(body),lock=LockService.getScriptLock();lock.waitLock(20000);
  try{
    const ss=SpreadsheetApp.openById(session.databaseId),ledger=operationLedger_(ss),prior=findOperation_(ledger,op);
    if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
    if(prior)throw new Error("A previous backup operation is incomplete; check Drive and Backup Log before retrying.");
    writeOperation_(ledger,op,"createSocietyBackup","","STARTED",{});
    const folder=createPrivateSocietyFolder_(session),stamp=Utilities.formatDate(new Date(),Session.getScriptTimeZone(),"yyyyMMdd_HHmmss");
    const copy=DriveApp.getFileById(session.databaseId).makeCopy("ABAS_BACKUP_"+session.societyCode+"_"+stamp,folder);
    copy.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
    const data={fileId:copy.getId(),fileName:copy.getName(),createdAt:new Date().toISOString(),societyCode:session.societyCode};
    const log=ensureInternalSheet_(ss,"_Backup Log",["Backup_ID","Society_Code","File_ID","File_Name","Created_At","Created_By","Backup_Type","Status"]);
    appendByHeaders_(log,{Backup_ID:"BKP-"+randomHex_(8),Society_Code:session.societyCode,File_ID:copy.getId(),File_Name:copy.getName(),Created_At:new Date(),Created_By:session.userId,Backup_Type:"Manual",Status:"Completed"});
    writeOperation_(ledger,op,"createSocietyBackup",copy.getId(),"DONE",data);
    auditEvent_(session,"CREATE","Backup",copy.getId(),"Society database backup completed","",data);
    return json_({status:"success",data});
  }finally{lock.releaseLock();}
}

function configureAutomatedBackup_(session,body){
  requireRole_(session,["Admin"]);
  const enabled=body.enabled!==false;
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==="runScheduledSocietyBackups").forEach(t=>ScriptApp.deleteTrigger(t));
  if(enabled){ScriptApp.newTrigger("runScheduledSocietyBackups").timeBased().everyDays(1).atHour(2).create();PropertiesService.getScriptProperties().setProperty("AUTOMATED_BACKUP_ENABLED","true");}
  else PropertiesService.getScriptProperties().setProperty("AUTOMATED_BACKUP_ENABLED","false");
  auditEvent_(session,"UPDATE","Backup Schedule","DAILY",enabled?"Daily backup trigger enabled":"Daily backup trigger disabled","", {enabled});
  return json_({status:"success",data:{enabled,frequency:"daily",approximateHour:2,timeZone:Session.getScriptTimeZone()}});
}

function runScheduledSocietyBackups(){
  if(PropertiesService.getScriptProperties().getProperty("AUTOMATED_BACKUP_ENABLED")!=="true")return;
  const lock=LockService.getScriptLock();lock.waitLock(25000);
  try{
    const central=SpreadsheetApp.openById(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
    const sm=central.getSheetByName("Society Master");if(!sm)throw new Error("Missing Society Master.");
    const societies=sheetObjects_(sm).filter(x=>String(x.Society_Status||"").toLowerCase()==="active");
    const root=DriveApp.getFolderById(getConfigValue_("DEFAULT_DRIVE_FOLDER_ID"));
    if(root.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Central backup root folder must be private.");
    const stamp=Utilities.formatDate(new Date(),Session.getScriptTimeZone(),"yyyyMMdd_HHmmss");
    const centralCopy=DriveApp.getFileById(central.getId()).makeCopy("ABAS_CENTRAL_MASTER_BACKUP_"+stamp,root);
    centralCopy.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
    const centralLog=ensureInternalSheet_(central,"_Backup Log",["Backup_ID","Society_Code","File_ID","File_Name","Created_At","Created_By","Backup_Type","Status"]);
    appendByHeaders_(centralLog,{Backup_ID:"BKP-"+randomHex_(8),Society_Code:"CENTRAL",File_ID:centralCopy.getId(),File_Name:centralCopy.getName(),Created_At:new Date(),Created_By:"AUTOMATION",Backup_Type:"Daily",Status:"Completed"});
    const results=[];
    societies.forEach(soc=>{
      try{
        const code=String(soc.Society_Code||""),db=String(soc.Database_ID||soc.Database_Spreadsheet_ID||soc["Database Spreadsheet ID"]||"");
        const folderId=String(soc.Drive_Folder_ID||soc.Drive_FolderID||soc["Drive Folder ID"]||"");
        if(!code||!db||!folderId)throw new Error("Missing society code, database ID or Drive folder ID.");
        const societyRoot=DriveApp.getFolderById(folderId);if(societyRoot.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Society Drive folder must be private.");
        const nested=societyRoot.getFoldersByName("Society_"+code);const folder=nested.hasNext()?nested.next():societyRoot.createFolder("Society_"+code);
        if(folder.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Society backup subfolder must be private.");
        const file=DriveApp.getFileById(db).makeCopy("ABAS_BACKUP_"+code+"_"+stamp,folder);file.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
        const societyDb=SpreadsheetApp.openById(db),log=ensureInternalSheet_(societyDb,"_Backup Log",["Backup_ID","Society_Code","File_ID","File_Name","Created_At","Created_By","Backup_Type","Status"]);
        appendByHeaders_(log,{Backup_ID:"BKP-"+randomHex_(8),Society_Code:code,File_ID:file.getId(),File_Name:file.getName(),Created_At:new Date(),Created_By:"AUTOMATION",Backup_Type:"Daily",Status:"Completed"});
        results.push({societyCode:code,status:"Completed",fileId:file.getId()});
      }catch(err){results.push({societyCode:String(soc.Society_Code||""),status:"Failed",message:safeError_(err)});}
    });
    const runLog=ensureInternalSheet_(central,"_Backup Run Log",["Run_ID","Run_At","Central_Backup_ID","Society_Results_JSON"]);
    appendByHeaders_(runLog,{Run_ID:"RUN-"+randomHex_(8),Run_At:new Date(),Central_Backup_ID:centralCopy.getId(),Society_Results_JSON:JSON.stringify(results)});
  }finally{lock.releaseLock();}
}

function listRecoveryOperations_(session,body){
  requireRole_(session,["Admin"]);
  const ss=SpreadsheetApp.openById(session.databaseId),sh=operationLedger_(ss);
  const rows=sheetObjects_(sh).filter(x=>String(x.Status)==="STARTED"||String(x.Status)==="RECOVERY_REQUIRED");
  return json_({status:"success",data:rows.slice(-100).reverse(),message:"Review these operations against their target register rows before retrying or manually reconciling."});
}

function listSocietyBackups_(session,body){
  requireRole_(session,["Admin"]);
  const ss=SpreadsheetApp.openById(session.databaseId),sh=ss.getSheetByName("_Backup Log");
  return json_({status:"success",data:sh?sheetObjects_(sh).filter(x=>String(x.Society_Code)===String(session.societyCode)).slice(-100).reverse():[]});
}

function restoreSocietyBackup_(session,body){
  requireRole_(session,["Admin"]);
  const backupId=cleanText_(body.backupFileId,200);if(!backupId)throw new Error("Backup file ID is required.");
  const op=requireOperationId_(body),lock=LockService.getScriptLock();lock.waitLock(25000);
  try{
    const target=SpreadsheetApp.openById(session.databaseId),ledger=operationLedger_(target),prior=findOperation_(ledger,op);
    if(prior&&prior.status==="DONE")return json_({status:"success",duplicate:true,data:JSON.parse(prior.result)});
    if(prior)throw new Error("A previous restore is incomplete. Inspect the target spreadsheet before retrying.");
    const log=target.getSheetByName("_Backup Log");if(!log)throw new Error("No backup log exists for this society.");
    const approved=sheetObjects_(log).some(x=>String(x.File_ID)===backupId&&String(x.Society_Code)===String(session.societyCode)&&String(x.Status)==="Completed");
    if(!approved)throw new Error("Backup is not registered to this society; restore denied.");
    const folder=createPrivateSocietyFolder_(session),file=DriveApp.getFileById(backupId);
    let inside=false;const parents=file.getParents();while(parents.hasNext()){if(parents.next().getId()===folder.getId())inside=true;}
    if(!inside)throw new Error("Backup file is outside this society's private backup folder.");
    writeOperation_(ledger,op,"restoreSocietyBackup",backupId,"STARTED",{});
    const pre=DriveApp.getFileById(session.databaseId).makeCopy("ABAS_PRE_RESTORE_"+session.societyCode+"_"+Date.now(),folder);pre.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
    const source=SpreadsheetApp.openById(backupId);
    const sourceSheets=source.getSheets();
    sourceSheets.forEach(src=>{
      const temp=src.copyTo(target);const tempName="__RESTORE__"+src.getName().slice(0,70)+"_"+randomHex_(3);temp.setName(tempName);
      const existing=target.getSheetByName(src.getName());if(existing&&existing.getSheetId()!==temp.getSheetId())target.deleteSheet(existing);
      temp.setName(src.getName());
    });
    const backupLog=ensureInternalSheet_(target,"_Backup Log",["Backup_ID","Society_Code","File_ID","File_Name","Created_At","Created_By","Backup_Type","Status"]);
    appendByHeaders_(backupLog,{Backup_ID:"BKP-"+randomHex_(8),Society_Code:session.societyCode,File_ID:backupId,File_Name:file.getName(),Created_At:new Date(),Created_By:session.userId,Backup_Type:"Restore Source",Status:"Completed"});
    appendByHeaders_(backupLog,{Backup_ID:"BKP-"+randomHex_(8),Society_Code:session.societyCode,File_ID:pre.getId(),File_Name:pre.getName(),Created_At:new Date(),Created_By:session.userId,Backup_Type:"Pre-Restore",Status:"Completed"});
    const restoreLog=ensureInternalSheet_(target,"_Restore Log",["Restore_ID","Backup_File_ID","Pre_Restore_Backup_ID","Restored_By","Restored_At","Status"]);
    appendByHeaders_(restoreLog,{Restore_ID:"RST-"+randomHex_(8),Backup_File_ID:backupId,Pre_Restore_Backup_ID:pre.getId(),Restored_By:session.userId,Restored_At:new Date(),Status:"Completed"});
    const result={restoredFrom:backupId,preRestoreBackupId:pre.getId(),restoredAt:new Date().toISOString(),sheetCount:sourceSheets.length};
    const restoredLedger=operationLedger_(target);
    writeOperation_(restoredLedger,op,"restoreSocietyBackup",backupId,"DONE",result);
    auditEvent_(session,"RESTORE","Society Database",backupId,"Database restored; pre-restore copy="+pre.getId(),"",result);
    return json_({status:"success",data:result});
  }finally{lock.releaseLock();}
}
function auditEvent_(session,action,module,recordId,remarks,oldValue,newValue){const sh=societySheet_(session,"Audit Log").sh;const stringify=v=>{if(v===undefined||v===null||v==="")return "";try{return JSON.stringify(v).slice(0,4500);}catch(e){return String(v).slice(0,4500);}};const row={Log_ID:"LOG-"+randomHex_(8),UserID:session.userId,User_Name:session.fullName||session.userId,Action_Type:action,Module_Name:module,Record_ID:recordId,Old_Value:stringify(oldValue),New_Value:stringify(newValue),Action_DateTime:new Date(),Remarks:cleanText_(remarks,500)};const headers=headerMap_(sh);sh.appendRow(headers.map(h=>Object.prototype.hasOwnProperty.call(row,h)?row[h]:""));invalidateExecSheetCache_(sh);}

function getConfigValue_(key){const value=PropertiesService.getScriptProperties().getProperty(key)||CONFIG[key];if(!value)throw new Error("Missing Apps Script Project Property: "+key);return String(value);}

function auditEventBatch_(session,entries){
  if(!Array.isArray(entries)||!entries.length)return;
  const sh=societySheet_(session,"Audit Log").sh;
  const headers=headerMap_(sh);
  const stringify=v=>{if(v===undefined||v===null||v==="")return "";try{return JSON.stringify(v).slice(0,4500);}catch(e){return String(v).slice(0,4500);}};
  const now=new Date();
  const rows=entries.map(e=>{
    const row={Log_ID:"LOG-"+randomHex_(8),UserID:session.userId,User_Name:session.fullName||session.userId,Action_Type:e.action,Module_Name:e.module,Record_ID:e.recordId,Old_Value:stringify(e.oldValue),New_Value:stringify(e.newValue),Action_DateTime:now,Remarks:cleanText_(e.remarks,500)};
    return headers.map(h=>Object.prototype.hasOwnProperty.call(row,h)?row[h]:"");
  });
  sh.getRange(sh.getLastRow()+1,1,rows.length,headers.length).setValues(rows);
  invalidateExecSheetCache_(sh);
}

function canonicalHeaderKey_(h) {
  return String(h || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}
function headerColumnIndex_(headers, expectedHeader) {
  const exact = headers.indexOf(expectedHeader);
  if (exact >= 0) return exact;
  const target = canonicalHeaderKey_(expectedHeader);
  for (let i = 0; i < headers.length; i++) {
    if (canonicalHeaderKey_(headers[i]) === target) return i;
  }
  return -1;
}
function findRowsByHeaderValue_(sh,header,value){
  if(!sh||sh.getLastRow()<2)return[];
  const headers=headerMap_(sh),col=headerColumnIndex_(headers,header);
  if(col<0)throw new Error("Missing required column: "+header);
  const sk=sheetCacheId_(sh);
  let values,display;
  if(sk&&_EXEC_CTX.depth>0&&_EXEC_CTX.rawValues[sk]&&_EXEC_CTX.displayValues[sk]){
    values=_EXEC_CTX.rawValues[sk].slice(1);
    display=_EXEC_CTX.displayValues[sk].slice(1);
  } else {
    const rowCount=sh.getLastRow()-1,range=sh.getRange(2,1,rowCount,headers.length);
    display=range.getDisplayValues();
    values=range.getValues();
    if(sk&&_EXEC_CTX.depth>0){
      _EXEC_CTX.rawValues[sk]=[headers].concat(values);
      _EXEC_CTX.displayValues[sk]=[headers].concat(display);
    }
  }
  const target=String(value).trim().toUpperCase(),out=[];
  for(let i=0;i<values.length;i++){
    const disp=display[i][col];
    const raw=values[i][col];
    const cellText=(disp!=null&&String(disp).trim()!=="")?String(disp):String(raw==null?"":raw);
    if(cellText.trim().toUpperCase()!==target)continue;
    const obj=objectFromRow_(headers,values[i]);obj.__row=i+2;out.push(obj);
  }
  return out;
}
const SOCIETY_USER_MASTER_HEADERS_ = [
  "UserID","Full_Name","Email_ID","Mobile_No","Role","PropertyID",
  "Ownership_ID","Account_Status","Last_Login","Created_By","Created_At","OwnerID"
];
function logMappingAudit_(eventName, details) {
  try {
    console.info("ABAS_MAPPING_AUDIT", JSON.stringify(Object.assign({ event: eventName }, details || {})));
  } catch (e) {}
}
function validatePropertyOwnershipRelation_(ss, propertyId, ownershipId, ownerId, options) {
  const opts = options || {};
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const pid = String(propertyId || "").trim();
  const oid = String(ownershipId || "").trim();
  const ownrId = String(ownerId || "").trim();
  if (!pid && !oid) return null;
  if (!ss) return { propertyId: pid, ownershipId: oid, ownerId: ownrId };

  if (pid) {
    const propSh = ss.getSheetByName("Property Master");
    if (propSh) {
      const propMatches = findRowsByHeaderValue_(propSh, "PropertyID", pid);
      const activeProp = propMatches.find(r => {
        const st = norm(rowField_(r, ["Property_Status", "Property Status"]) || "Active");
        return st === "ACTIVE" || st === "";
      });
      if (!activeProp) {
        throw new Error("Invalid or inactive PropertyID: " + pid);
      }
    }
  }

  const ownSh = ss.getSheetByName("Ownership History");
  if (!ownSh) return { propertyId: pid, ownershipId: oid, ownerId: ownrId };

  if (oid) {
    const oidRows = findRowsByHeaderValue_(ownSh, "Ownership_ID", oid);
    const activeOidRows = oidRows.filter(r => {
      const st = norm(rowField_(r, ["Ownership_Status", "Ownership Status"]));
      return st === "CURRENT" || st === "ACTIVE";
    });
    if (!activeOidRows.length && pid && !oidRows.length) {
      // Handle legacy User Master rows where an OwnerID (e.g. OWNER-002) was placed in the Ownership_ID column:
      // only resolve when there is a single unambiguous active/current ownership row for that PropertyID + OwnerID.
      const propCurrentByOwner = findRowsByHeaderValue_(ownSh, "PropertyID", pid).filter(r => {
        const st = norm(rowField_(r, ["Ownership_Status", "Ownership Status"]));
        const rOwner = norm(rowField_(r, ["OwnerID", "Owner_ID", "Owner ID"]));
        return (st === "CURRENT" || st === "ACTIVE") && rOwner === norm(oid);
      });
      if (propCurrentByOwner.length === 1) {
        if (ownrId && norm(ownrId) !== norm(oid)) {
          throw new Error("OwnerID " + ownrId + " does not match Ownership_ID " + oid + ".");
        }
        const matchedByOwner = propCurrentByOwner[0];
        const resolvedOid = String(rowField_(matchedByOwner, ["Ownership_ID", "OwnershipID", "Ownership ID"]) || "").trim();
        const resolvedOwner = String(rowField_(matchedByOwner, ["OwnerID", "Owner_ID", "Owner ID"]) || oid).trim();
        logMappingAudit_("RESOLVED_OWNER_ID_IN_OWNERSHIP_COLUMN", {
          propertyId: pid,
          providedValue: oid,
          resolvedOwnershipId: resolvedOid
        });
        return {
          propertyId: String(rowField_(matchedByOwner, ["PropertyID", "Property_ID", "Property ID"]) || pid).trim(),
          ownershipId: resolvedOid,
          ownerId: resolvedOwner
        };
      }
      if (propCurrentByOwner.length > 1) {
        throw new Error("Multiple current ownership records exist for PropertyID " + pid + ". Please select an explicit Ownership_ID.");
      }
    }
    if (!activeOidRows.length) {
      throw new Error("Invalid or inactive Ownership_ID: " + oid);
    }
    const matched = pid
      ? activeOidRows.find(r => norm(rowField_(r, ["PropertyID", "Property_ID", "Property ID"])) === norm(pid))
      : activeOidRows[0];
    if (!matched) {
      throw new Error("Ownership_ID " + oid + " does not belong to PropertyID " + pid + ".");
    }
    const resolvedOwner = String(rowField_(matched, ["OwnerID", "Owner_ID", "Owner ID"]) || "").trim();
    if (ownrId && resolvedOwner && norm(ownrId) !== norm(resolvedOwner)) {
      throw new Error("OwnerID " + ownrId + " does not match Ownership_ID " + oid + ".");
    }
    return {
      propertyId: String(rowField_(matched, ["PropertyID", "Property_ID", "Property ID"]) || pid).trim(),
      ownershipId: String(rowField_(matched, ["Ownership_ID", "OwnershipID", "Ownership ID"]) || oid).trim(),
      ownerId: resolvedOwner || ownrId
    };
  }

  if (opts.allowPartialMissing) {
    return { propertyId: pid, ownershipId: "", ownerId: ownrId };
  }

  const propOwnRows = findRowsByHeaderValue_(ownSh, "PropertyID", pid).filter(r => {
    const st = norm(rowField_(r, ["Ownership_Status", "Ownership Status"]));
    return st === "CURRENT" || st === "ACTIVE";
  });
  if (!propOwnRows.length) {
    throw new Error("No active current ownership record exists for PropertyID " + pid + ".");
  }
  const filteredByOwner = ownrId
    ? propOwnRows.filter(r => norm(rowField_(r, ["OwnerID", "Owner_ID", "Owner ID"])) === norm(ownrId))
    : propOwnRows;
  if (ownrId && !filteredByOwner.length) {
    throw new Error("No current ownership record matches PropertyID " + pid + " and OwnerID " + ownrId + ".");
  }
  if (filteredByOwner.length > 1 && opts.requireExplicitIfMultiple) {
    throw new Error("Multiple current ownership records exist for PropertyID " + pid + ". Please select an explicit Ownership_ID.");
  }
  const single = filteredByOwner[0];
  return {
    propertyId: pid,
    ownershipId: String(rowField_(single, ["Ownership_ID", "OwnershipID", "Ownership ID"]) || "").trim(),
    ownerId: String(rowField_(single, ["OwnerID", "Owner_ID", "Owner ID"]) || ownrId || "").trim()
  };
}
function societyUserMasterIndex_(databaseId) {
  const empty = { sh: null, byUserId: {}, byEmail: {}, byLoginId: {} };
  if (!databaseId) return empty;
  try {
    const ss = SpreadsheetApp.openById(String(databaseId));
    const sh = ss.getSheetByName("User Master & Role Management");
    if (!sh || sh.getLastRow() < 2) return { sh: sh || null, byUserId: {}, byEmail: {}, byLoginId: {} };
    const rows = sheetObjects_(sh);
    const byUserId = {}, byEmail = {}, byLoginId = {};
    rows.forEach(r => {
      const uid = String(rowField_(r, ["UserID", "User_ID", "User ID"]) || "").trim().toUpperCase();
      const email = normalizeEmail_(rowField_(r, ["Email_ID", "Email", "Email ID"]));
      const loginId = normalizeLogin_(rowField_(r, ["Login_ID", "Login ID"]));
      if (uid && !byUserId[uid]) byUserId[uid] = r;
      if (email && !byEmail[email]) byEmail[email] = r;
      if (loginId && !byLoginId[loginId]) byLoginId[loginId] = r;
    });
    return { sh, byUserId, byEmail, byLoginId };
  } catch (e) {
    return empty;
  }
}
function findSocietyUserMasterMatch_(idx, user) {
  if (!idx || !user) return null;
  const uid = String(rowField_(user, ["UserID", "User_ID", "Access_ID"]) || "").trim().toUpperCase();
  const email = normalizeEmail_(rowField_(user, ["Email_ID", "Email", "Email ID"]));
  const loginId = normalizeLogin_(rowField_(user, ["Login_ID", "Login ID"]));
  return (uid && idx.byUserId[uid]) || (loginId && idx.byLoginId[loginId]) || (email && idx.byEmail[email]) || null;
}
function mergeUserWithMasterRow_(user, masterRow) {
  if (!user) return user;
  if (!masterRow) return user;
  const out = Object.assign({}, user);
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const centralProp = String(rowField_(user, ["PropertyID", "Property_ID", "Property ID"]) || "").trim();
  const masterProp = String(rowField_(masterRow, ["PropertyID", "Property_ID", "Property ID"]) || "").trim();
  const centralOwn = String(rowField_(user, ["Ownership_ID", "OwnershipID", "Ownership ID"]) || "").trim();
  const masterOwn = String(rowField_(masterRow, ["Ownership_ID", "OwnershipID", "Ownership ID"]) || "").trim();
  const centralOwner = String(rowField_(user, ["OwnerID", "Owner_ID", "Owner ID"]) || "").trim();
  const masterOwner = String(rowField_(masterRow, ["OwnerID", "Owner_ID", "Owner ID"]) || "").trim();
  const conflicts = {};
  if (centralProp && masterProp && norm(centralProp) !== norm(masterProp)) {
    conflicts.PropertyID = { central: centralProp, society: masterProp };
  } else if (!centralProp && masterProp) {
    out.PropertyID = masterProp;
  }
  if (centralOwn && masterOwn && norm(centralOwn) !== norm(masterOwn)) {
    conflicts.Ownership_ID = { central: centralOwn, society: masterOwn };
  } else if (!centralOwn && masterOwn) {
    out.Ownership_ID = masterOwn;
  }
  if (centralOwner && masterOwner && norm(centralOwner) !== norm(masterOwner)) {
    conflicts.OwnerID = { central: centralOwner, society: masterOwner };
  } else if (!centralOwner && masterOwner) {
    out.OwnerID = masterOwner;
  }
  if (Object.keys(conflicts).length) {
    out.__mappingConflict = true;
    out.__mappingConflictDetails = conflicts;
    logMappingAudit_("MAPPING_CONFLICT_DETECTED", {
      userId: String(user.UserID || user.Access_ID || "").trim(),
      conflicts: conflicts
    });
  }
  if (!String(out.Full_Name || "").trim() && String(masterRow.Full_Name || "").trim()) out.Full_Name = String(masterRow.Full_Name).trim();
  if (!String(out.Email_ID || "").trim() && String(masterRow.Email_ID || "").trim()) out.Email_ID = String(masterRow.Email_ID).trim();
  if (!String(out.Mobile_No || "").trim() && String(masterRow.Mobile_No || "").trim()) out.Mobile_No = String(masterRow.Mobile_No).trim();
  if (!String(rowField_(out, ["Role", "User_Role", "User Role"]) || "").trim()) {
    const masterRole = String(rowField_(masterRow, ["Role", "User_Role", "User Role"]) || "").trim();
    if (masterRole) out.Role = masterRole;
  }
  if (!String(rowField_(out, ["Access_Start_Date", "Access Start Date"]) || "").trim()) {
    const masterStart = rowField_(masterRow, ["Access_Start_Date", "Access Start Date"]);
    if (masterStart) out.Access_Start_Date = masterStart;
  }
  if (!String(rowField_(out, ["Access_End_Date", "Access End Date"]) || "").trim()) {
    const masterEnd = rowField_(masterRow, ["Access_End_Date", "Access End Date"]);
    if (masterEnd) out.Access_End_Date = masterEnd;
  }
  if (!String(out.Created_By || "").trim() && String(masterRow.Created_By || "").trim()) out.Created_By = String(masterRow.Created_By).trim();
  if (!String(out.Created_At || "").trim() && String(masterRow.Created_At || "").trim()) out.Created_At = masterRow.Created_At;
  const masterStatus = String(rowField_(masterRow, ["Account_Status", "Account Status"]) || "").trim();
  if (masterStatus && masterStatus.toLowerCase() !== "active") {
    out.Account_Status = masterStatus;
  }
  return out;
}
function enrichUserWithSocietyMaster_(databaseId, user) {
  if (!databaseId || !user) return user;
  const idx = societyUserMasterIndex_(databaseId);
  const match = findSocietyUserMasterMatch_(idx, user);
  return mergeUserWithMasterRow_(user, match);
}
function updateSocietyUserMasterLastLogin_(databaseId, userId, now) {
  if (!databaseId || !userId) return false;
  try {
    const ss = SpreadsheetApp.openById(String(databaseId));
    const sh = ss.getSheetByName("User Master & Role Management");
    if (!sh) return false;
    const found = rowById_(sh, "UserID", String(userId).trim());
    if (!found) return false;
    const headers = headerMap_(sh);
    if (headers.indexOf("Last_Login") < 0) return false;
    updateByHeaders_(sh, found.row, { Last_Login: now }, ["UserID"]);
    return true;
  } catch (e) {
    return false;
  }
}
function syncSocietyUserMasterRow_(databaseId, userRecord, options) {
  if (!databaseId || !userRecord) return;
  const opts = options || {};
  const allowClear = opts.allowExplicitMappingClear === true;
  try {
    const ss = SpreadsheetApp.openById(String(databaseId));
    const sh = ss.getSheetByName("User Master & Role Management");
    if (!sh) return;
    ensureHeaders_(sh, SOCIETY_USER_MASTER_HEADERS_);
    const uid = String(userRecord.UserID || userRecord.Access_ID || "").trim();
    if (!uid) return;
    const found = rowById_(sh, "UserID", uid);
    const existingObj = found ? objectFromRow_(found.headers, found.values) : {};

    const pickPreserved = (incomingVal, existingVal) => {
      const inc = String(incomingVal == null ? "" : incomingVal).trim();
      const ext = String(existingVal == null ? "" : existingVal).trim();
      if (inc) return inc;
      if (allowClear) return "";
      return ext;
    };

    const incomingProp = rowField_(userRecord, ["PropertyID", "Property_ID", "Property ID"]);
    const existingProp = rowField_(existingObj, ["PropertyID", "Property_ID", "Property ID"]);
    const incomingOwn = rowField_(userRecord, ["Ownership_ID", "OwnershipID", "Ownership ID"]);
    const existingOwn = rowField_(existingObj, ["Ownership_ID", "OwnershipID", "Ownership ID"]);
    const incomingOwner = rowField_(userRecord, ["OwnerID", "Owner_ID", "Owner ID"]);
    const existingOwner = rowField_(existingObj, ["OwnerID", "Owner_ID", "Owner ID"]);

    const safeProp = pickPreserved(incomingProp, existingProp);
    const safeOwn = pickPreserved(incomingOwn, existingOwn);
    const safeOwner = pickPreserved(incomingOwner, existingOwner);

    const safeObj = {
      UserID: uid,
      Full_Name: String(userRecord.Full_Name || existingObj.Full_Name || ""),
      Email_ID: String(userRecord.Email_ID || existingObj.Email_ID || ""),
      Mobile_No: String(userRecord.Mobile_No || existingObj.Mobile_No || ""),
      Role: normalizeRole_(userRecord.Role) || String(userRecord.Role || existingObj.Role || ""),
      PropertyID: safeProp,
      Ownership_ID: safeOwn,
      OwnerID: safeOwner,
      Account_Status: String(userRecord.Account_Status || existingObj.Account_Status || ""),
      Last_Login: userRecord.Last_Login || existingObj.Last_Login || "",
      Created_By: String(userRecord.Created_By || existingObj.Created_By || ""),
      Created_At: userRecord.Created_At || existingObj.Created_At || ""
    };
    if (found) {
      updateByHeaders_(sh, found.row, safeObj, ["UserID", "Created_By", "Created_At"]);
    } else {
      appendByHeaders_(sh, safeObj);
    }
    if (!allowClear && ((existingProp && !incomingProp) || (existingOwn && !incomingOwn) || (existingOwner && !incomingOwner))) {
      logMappingAudit_("SYNC_PRESERVED_EXISTING_MAPPING", {
        userId: uid,
        preserved: { PropertyID: safeProp, Ownership_ID: safeOwn, OwnerID: safeOwner }
      });
    }
  } catch (e) {}
}
function societyAndUsers_(code) {
  const master=openSsCached_(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
  const societySheet=master.getSheetByName("Society Master");if(!societySheet)throw new Error('Missing Central Master tab: Society Master');
  const societyRows=findRowsByHeaderValue_(societySheet,"Society_Code",code);const society=societyRows[0];
  if(societyRows.length!==1||!society||String(society.Society_Status||"").trim().toLowerCase()!=="active")throw new Error("Society not found, duplicated or inactive.");
  society.Database_ID=society.Database_ID||society.Database_Spreadsheet_ID||society["Database Spreadsheet ID"];if(!society.Database_ID)throw new Error("Society database is not configured.");
  const usersSheet=master.getSheetByName("Society User Access");if(!usersSheet)throw new Error('Missing Central Master tab: Society User Access');
  ensureHeaders_(usersSheet,USER_HEADERS);
  const rawRows=findRowsByHeaderValue_(usersSheet,"Society_Code",code);
  const idx = societyUserMasterIndex_(society.Database_ID);
  const rows = rawRows.map(r => mergeUserWithMasterRow_(r, findSocietyUserMasterMatch_(idx, r)));
  return {society,usersSheet,rows};
}
/**
 * Login-only lookup: find the exact Society_Code and Login_ID rows instead of
 * downloading and parsing every user row for that society on every sign-in.
 * Password hash verification remains unchanged (12,000 HMAC-SHA256 rounds).
 */
function cachedAuthHeaders_(sh) {
  const cache = CacheService.getScriptCache();
  const key = "AUTH_HEADERS_" + sha256_(String(sh.getParent().getId()) + "|" + sh.getName());
  const cached = cache.get(key);
  if (cached) {
    try { const parsed = JSON.parse(cached); if (Array.isArray(parsed) && parsed.length) return parsed; }
    catch (e) { cache.remove(key); }
  }
  const headers = headerMap_(sh);
  cache.put(key, JSON.stringify(headers), 300);
  return headers;
}

function loginContext_(code, loginId) {
  const master = SpreadsheetApp.openById(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
  const societySheet = master.getSheetByName("Society Master");
  const usersSheet = master.getSheetByName("Society User Access");
  if (!societySheet) throw new Error('Missing Central Master tab: Society Master');
  if (!usersSheet) throw new Error('Missing Central User Access tab: Society User Access');
  // Authentication is read-only with respect to sheet structure. Header repair belongs
  // to setup/admin maintenance, not the login critical path.
  const societyHeaders = cachedAuthHeaders_(societySheet);
  const societyCodeCol = headerColumnIndex_(societyHeaders, "Society_Code") + 1;
  if (!societyCodeCol) throw new Error("Missing required column: Society_Code");
  const societyLast = societySheet.getLastRow();
  if (societyLast < 2) throw new Error("Society not found, duplicated or inactive.");
  // Cache only row indexes (never credentials or database values). Each cached
  // row is reread and validated on every login; stale/invalid cache falls back
  // to a fresh TextFinder lookup. This reduces repeated scans without delaying
  // Society deactivation or Database_ID changes beyond the current request.
  const indexCache = CacheService.getScriptCache();
  const societyIndexKey = "AUTH_SOCIETY_ROW_" + sha256_(String(code));
  let societyRow = Number(indexCache.get(societyIndexKey) || 0);
  let society = null;
  if (societyRow >= 2 && societyRow <= societyLast) {
    const cachedSociety = objectFromRow_(societyHeaders, societySheet.getRange(societyRow, 1, 1, societyHeaders.length).getValues()[0]);
    if (String(cachedSociety.Society_Code || rowField_(cachedSociety, ["Society_Code", "Society Code"]) || "").trim().toUpperCase() === code) society = cachedSociety;
    else societyRow = 0;
  } else societyRow = 0;
  if (!societyRow) {
    const societyMatches = societySheet.getRange(2, societyCodeCol, societyLast - 1, 1)
      .createTextFinder(String(code)).matchCase(false).matchEntireCell(true).findAll();
    if (societyMatches.length === 1) {
      societyRow = societyMatches[0].getRow();
      society = objectFromRow_(societyHeaders, societySheet.getRange(societyRow, 1, 1, societyHeaders.length).getValues()[0]);
      indexCache.put(societyIndexKey, String(societyRow), 300);
    } else if (societyMatches.length === 0) {
      const fallbackSocieties = findRowsByHeaderValue_(societySheet, "Society_Code", code);
      if (fallbackSocieties.length !== 1) throw new Error("Society not found, duplicated or inactive.");
      society = fallbackSocieties[0];
      societyRow = society.__row;
      indexCache.put(societyIndexKey, String(societyRow), 300);
    } else {
      throw new Error("Society not found, duplicated or inactive.");
    }
  }
  if (String(rowField_(society, ["Society_Status", "Society Status"]) || "").trim().toLowerCase() !== "active") throw new Error("Society not found, duplicated or inactive.");
  society.Database_ID = society.Database_ID || society.Database_Spreadsheet_ID || society["Database Spreadsheet ID"];
  if (!society.Database_ID) throw new Error("Society database is not configured.");

  const userHeaders = cachedAuthHeaders_(usersSheet);
  const loginCol = headerColumnIndex_(userHeaders, "Login_ID") + 1;
  const societyCol = headerColumnIndex_(userHeaders, "Society_Code") + 1;
  if (!loginCol || !societyCol) throw new Error("Society User Access is missing Login_ID or Society_Code.");
  const userLast = usersSheet.getLastRow();
  if (userLast < 2) return { society, usersSheet, user: null };
  const userIndexKey = "AUTH_USER_ROW_" + sha256_(String(code) + "|" + String(loginId));
  let cachedUserRow = Number(indexCache.get(userIndexKey) || 0);
  let user = null;
  if (cachedUserRow >= 2 && cachedUserRow <= userLast) {
    const cachedRange = usersSheet.getRange(cachedUserRow, 1, 1, userHeaders.length);
    const cachedValues = cachedRange.getValues()[0];
    const cachedDisplay = cachedRange.getDisplayValues()[0];
    const cachedUser = objectFromRow_(userHeaders, cachedValues);
    if (!cachedUser.Society_Code && cachedDisplay[societyCol - 1] !== "") cachedUser.Society_Code = cachedDisplay[societyCol - 1];
    if ((cachedUser.Login_ID == null || cachedUser.Login_ID === "") && cachedDisplay[loginCol - 1] !== "") cachedUser.Login_ID = cachedDisplay[loginCol - 1];
    if (normalizeSociety_(cachedUser.Society_Code) === code && normalizeLogin_(cachedUser.Login_ID) === loginId) {
      cachedUser.__row = cachedUserRow;
      user = cachedUser;
    } else cachedUserRow = 0;
  } else cachedUserRow = 0;
  const candidates = user ? [] : usersSheet.getRange(2, loginCol, userLast - 1, 1)
    .createTextFinder(String(loginId)).matchCase(false).matchEntireCell(true).findAll();
  // TextFinder narrows Login_ID candidates. For a small row span, read the
  // candidates together in one service call and validate Society_Code in code.
  const matchedCandidates = [];
  const candidateRows = candidates.map(r => r.getRow()).sort((a,b)=>a-b);
  if (candidateRows.length) {
    const first = candidateRows[0], last = candidateRows[candidateRows.length-1];
    const span = last-first+1;
    if (span <= 200) {
      const range = usersSheet.getRange(first,1,span,userHeaders.length);
      const batch = range.getValues();
      const batchDisplay = range.getDisplayValues();
      for (let i=0;i<candidateRows.length;i++) {
        const row=candidateRows[i], idx=row-first, candidate=objectFromRow_(userHeaders,batch[idx]);
        const rawSoc = normalizeSociety_(batchDisplay[idx][societyCol - 1] !== "" ? batchDisplay[idx][societyCol - 1] : rowField_(candidate, ["Society_Code", "Society Code"]));
        if (rawSoc !== code) continue;
        if ((candidate.Login_ID == null || candidate.Login_ID === "") && batchDisplay[idx][loginCol - 1] !== "") {
          candidate.Login_ID = batchDisplay[idx][loginCol - 1];
        }
        candidate.__row=row;
        matchedCandidates.push(candidate);
      }
    } else {
      // Avoid broad reads where duplicate IDs span an unusually large row range.
      for (let i=0;i<candidateRows.length;i++) {
        const row=candidateRows[i], rRange=usersSheet.getRange(row,1,1,userHeaders.length);
        const values=rRange.getValues()[0], disp=rRange.getDisplayValues()[0];
        const candidate=objectFromRow_(userHeaders,values);
        const rawSoc = normalizeSociety_(disp[societyCol - 1] !== "" ? disp[societyCol - 1] : rowField_(candidate, ["Society_Code", "Society Code"]));
        if (rawSoc !== code) continue;
        if ((candidate.Login_ID == null || candidate.Login_ID === "") && disp[loginCol - 1] !== "") {
          candidate.Login_ID = disp[loginCol - 1];
        }
        candidate.__row=row;
        matchedCandidates.push(candidate);
      }
    }
  }
  const hasActiveCandidate = matchedCandidates.some(c => String(rowField_(c, ["Account_Status", "Account Status"]) || "").trim().toLowerCase() === "active");
  if (!user && !hasActiveCandidate) {
    // Fallback scan handles whitespace-padded or numeric-formatted Login_ID cells missed by TextFinder.
    matchedCandidates.length = 0;
    const range = usersSheet.getRange(2, 1, userLast - 1, userHeaders.length);
    const display = range.getDisplayValues(), values = range.getValues();
    for (let i = 0; i < values.length; i++) {
      const socCell = display[i][societyCol - 1] !== "" ? display[i][societyCol - 1] : values[i][societyCol - 1];
      const loginCell = display[i][loginCol - 1] !== "" ? display[i][loginCol - 1] : values[i][loginCol - 1];
      const rawSoc = normalizeSociety_(socCell);
      const rawLogin = normalizeLogin_(loginCell);
      if (rawSoc !== code || rawLogin !== loginId) continue;
      const candidate = objectFromRow_(userHeaders, values[i]);
      if ((candidate.Login_ID == null || candidate.Login_ID === "") && display[i][loginCol - 1] !== "") {
        candidate.Login_ID = display[i][loginCol - 1];
      }
      candidate.__row = i + 2;
      matchedCandidates.push(candidate);
    }
  }
  if (!user && matchedCandidates.length === 1) {
    user = matchedCandidates[0];
    indexCache.put(userIndexKey, String(user.__row), 300);
  } else if (!user && matchedCandidates.length > 1) {
    const activeMatches = matchedCandidates.filter(c => String(rowField_(c, ["Account_Status", "Account Status"]) || "").trim().toLowerCase() === "active");
    if (activeMatches.length === 1) {
      user = activeMatches[0];
      indexCache.put(userIndexKey, String(user.__row), 300);
    } else if (activeMatches.length > 1) {
      throw new Error("Duplicate Login_ID found for this society.");
    } else {
      user = matchedCandidates[0];
    }
  }
  return { society, usersSheet, user };
}

function sessionUserCacheKey_(societyCode,userId) {
  return "AUTH_USER_" + sha256_(String(societyCode) + "|" + String(userId));
}
function invalidateSessionUserCache_(societyCode,userId) {
  const cache=CacheService.getScriptCache();
  cache.remove(sessionUserCacheKey_(societyCode,userId));
  cache.remove("USER_NAMES_"+sha256_(String(societyCode||"").trim().toUpperCase()));
}
function getCachedSessionUser_(societyCode,userId) {
  const cache=CacheService.getScriptCache(),key=sessionUserCacheKey_(societyCode,userId);
  const cached=cache.get(key);
  if(cached){try{return JSON.parse(cached);}catch(e){cache.remove(key);}}
  const context=societyAndUsers_(societyCode), rows=context.rows;
  const targetUid=String(userId||"").trim().toUpperCase();
  const user=rows.find(r=>String(rowField_(r,["UserID","User_ID","Access_ID"])||"").trim().toUpperCase()===targetUid);
  if(!user)return null;
  let propId=String(rowField_(user,["PropertyID","Property_ID","Property ID"])||"").trim();
  let ownId=String(rowField_(user,["Ownership_ID","OwnershipID","Ownership ID"])||"").trim();
  let ownerId=String(rowField_(user,["OwnerID","Owner_ID","Owner ID"])||"").trim();
  const role=normalizeRole_(rowField_(user,["Role","User_Role","User Role"]));
  if(role==="Resident"&&!user.__mappingConflict&&(propId||ownId)&&context.society&&context.society.Database_ID){
    try{
      const ss=openSsCached_(String(context.society.Database_ID));
      const verified=validatePropertyOwnershipRelation_(ss,propId,ownId,ownerId,{allowPartialMissing:!ownId});
      if(verified){
        if(verified.propertyId)propId=verified.propertyId;
        if(verified.ownershipId)ownId=verified.ownershipId;
        if(verified.ownerId)ownerId=verified.ownerId;
      }
    }catch(e){}
  }
  const safe=Object.assign(publicUser_(user),{PropertyID:propId,Ownership_ID:ownId,OwnerID:ownerId});
  // Short cache reduces a full Central Master read on every API request.
  // Account/role changes explicitly invalidate this entry; manual Sheet edits
  // take effect within at most 30 seconds.
  cache.put(key,JSON.stringify(safe),30);
  return safe;
}
function getUserRow_(session) {
  const user=getCachedSessionUser_(session.societyCode,session.userId);
  if(!user) throw new Error(session&&session.role==="Resident"?"Resident profile not found.":"User not found.");
  return user;
}
function publicUser_(u) {
  if(!u) return {};
  return {UserID:String(u.UserID||u.Access_ID||"").trim(),Login_ID:String(u.Login_ID==null?"":u.Login_ID).trim(),Full_Name:String(u.Full_Name||""),Email_ID:String(u.Email_ID||"").trim(),Mobile_No:String(u.Mobile_No||""),Role:normalizeRole_(u.Role)||String(u.Role||"").trim(),PropertyID:String(rowField_(u,["PropertyID","Property_ID","Property ID"])||"").trim(),Ownership_ID:String(rowField_(u,["Ownership_ID","OwnershipID","Ownership ID"])||"").trim(),OwnerID:String(rowField_(u,["OwnerID","Owner_ID","Owner ID"])||"").trim(),Mapping_Conflict:Boolean(u.__mappingConflict || u.Mapping_Conflict),Mapping_Conflict_Fields:u.__mappingConflictDetails?Object.keys(u.__mappingConflictDetails):(Array.isArray(u.Mapping_Conflict_Fields)?u.Mapping_Conflict_Fields:[]),Account_Status:String(rowField_(u,["Account_Status","Account Status"])||"").trim(),Access_Start_Date:String(rowField_(u,["Access_Start_Date","Access Start Date"])||"").trim(),Access_End_Date:String(rowField_(u,["Access_End_Date","Access End Date"])||"").trim(),Profile_Address:String(u.Profile_Address||""),Emergency_Contact:String(u.Emergency_Contact||""),KYC_Status:String(u.KYC_Status||"Not Submitted"),KYC_Documents:parseJsonArray_(u.KYC_Documents).map(d=>({fileId:d.fileId,fileName:d.fileName,uploadedAt:d.uploadedAt,status:d.status})) ,Last_Login:String(u.Last_Login||""),Created_By:String(u.Created_By||""),Created_At:String(u.Created_At||"")};
}
function requireSession_(token) {
  if(!token) throw new Error("Authentication required. Sign in again.");
  const raw=CacheService.getScriptCache().get("SESSION_"+token);
  if(!raw) throw new Error("Session expired. Sign in again.");
  const session=JSON.parse(raw);
  // Re-check account status and current role on every protected request so Admin
  // approval/rejection or role changes take effect without waiting for token expiry.
  const user=getCachedSessionUser_(session.societyCode,session.userId);
  if(!user) {
    CacheService.getScriptCache().remove("SESSION_"+token);
    throw new Error(session.role==="Resident"?"Resident profile not found.":"Your account is inactive.");
  }
  if(String(user.Account_Status || "").trim().toLowerCase()!=="active") {
    CacheService.getScriptCache().remove("SESSION_"+token);
    throw new Error("Your account is inactive.");
  }
  try {
    checkAccessWindow_(user);
  } catch (windowErr) {
    CacheService.getScriptCache().remove("SESSION_"+token);
    throw windowErr;
  }
  const currentRole=normalizeRole_(user.Role);
  if(!["Admin","Committee","Accountant","Resident"].includes(currentRole)) {
    CacheService.getScriptCache().remove("SESSION_"+token);
    throw new Error("Your account role is not authorized. Contact your society Admin.");
  }
  if(user.Mapping_Conflict && currentRole === "Resident") {
    throw new Error("User mapping conflict detected between Central and Society records. Contact your Society Admin.");
  }
  session.role=currentRole;
  session.mappingConflict=Boolean(user.Mapping_Conflict);
  if(user.Mapping_Conflict && currentRole !== "Resident") {
    const conflictFields=Array.isArray(user.Mapping_Conflict_Fields)?user.Mapping_Conflict_Fields:[];
    if(!conflictFields.length || conflictFields.indexOf("PropertyID")>=0) {
      session.propertyId="";
      session.ownershipId="";
      session.ownerId="";
    } else {
      session.propertyId=String(rowField_(user,["PropertyID","Property_ID","Property ID"])||session.propertyId||"").trim();
      session.ownershipId=conflictFields.indexOf("Ownership_ID")>=0?"":String(rowField_(user,["Ownership_ID","OwnershipID","Ownership ID"])||session.ownershipId||"").trim();
      session.ownerId=conflictFields.indexOf("OwnerID")>=0?"":String(rowField_(user,["OwnerID","Owner_ID","Owner ID"])||session.ownerId||"").trim();
    }
  } else {
    const freshProp=String(rowField_(user,["PropertyID","Property_ID","Property ID"])||"").trim();
    const freshOwn=String(rowField_(user,["Ownership_ID","OwnershipID","Ownership ID"])||"").trim();
    const freshOwner=String(rowField_(user,["OwnerID","Owner_ID","Owner ID"])||"").trim();
    session.propertyId=freshProp || String(session.propertyId||"").trim();
    session.ownershipId=freshOwn || String(session.ownershipId||"").trim();
    session.ownerId=freshOwner || String(session.ownerId||"").trim();
  }
  session.fullName=String(user.Full_Name||session.fullName);
  session.email=String(user.Email_ID||session.email);
  session.mobile=String(user.Mobile_No||session.mobile);
  // Sliding expiry: an active user remains signed in while using the app,
  // but an idle session still expires after the configured TTL.
  CacheService.getScriptCache().put("SESSION_"+token,JSON.stringify(session),CONFIG.SESSION_TTL_SECONDS);
  return session;
}
function requireRole_(session,roles) {if(!roles.includes(session.role)) throw new Error("Permission denied.");}
const SHA256_K_ = new Int32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
]);
const SHA256_H0_ = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
const B64_CHARS_ = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function utf8Bytes_(str) {
  const s = unescape(encodeURIComponent(String(str)));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function sha256Compress_(state, block, w) {
  for (let i = 0; i < 16; i++) {
    const j = i * 4;
    w[i] = (block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3];
  }
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15], y = w[i - 2];
    const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
    const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3];
  let e = state[4], f = state[5], g = state[6], h = state[7];
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ ((~e) & g);
    const temp1 = (h + S1 + ch + SHA256_K_[i] + w[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) | 0;
    h = g; g = f; f = e; e = (d + temp1) | 0;
    d = c; c = b; b = a; a = (temp1 + temp2) | 0;
  }
  state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0;
  state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0;
  state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
}
function sha256Raw_(bytes) {
  const len = bytes.length;
  const totalLen = ((len + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  padded[totalLen - 8] = (bitLenHi >>> 24) & 0xff;
  padded[totalLen - 7] = (bitLenHi >>> 16) & 0xff;
  padded[totalLen - 6] = (bitLenHi >>> 8) & 0xff;
  padded[totalLen - 5] = bitLenHi & 0xff;
  padded[totalLen - 4] = (bitLenLo >>> 24) & 0xff;
  padded[totalLen - 3] = (bitLenLo >>> 16) & 0xff;
  padded[totalLen - 2] = (bitLenLo >>> 8) & 0xff;
  padded[totalLen - 1] = bitLenLo & 0xff;
  const state = new Int32Array(SHA256_H0_);
  const w = new Int32Array(64);
  for (let off = 0; off < totalLen; off += 64) {
    sha256Compress_(state, padded.subarray(off, off + 64), w);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    const v = state[i];
    out[i * 4] = (v >>> 24) & 0xff;
    out[i * 4 + 1] = (v >>> 16) & 0xff;
    out[i * 4 + 2] = (v >>> 8) & 0xff;
    out[i * 4 + 3] = v & 0xff;
  }
  return out;
}
function hashPassword_(salt,password) {
  // Pure-JS V8 iterated HMAC-SHA256 KDF (bit-identical to Utilities.computeHmacSha256Signature + base64Encode, ~300x faster).
  let key = utf8Bytes_(salt);
  if (key.length > 64) key = sha256Raw_(key);
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const b = i < key.length ? key[i] : 0;
    ipad[i] = b ^ 0x36;
    opad[i] = b ^ 0x5c;
  }
  const w = new Int32Array(64);
  const ipadInit = new Int32Array(SHA256_H0_);
  sha256Compress_(ipadInit, ipad, w);
  const opadInit = new Int32Array(SHA256_H0_);
  sha256Compress_(opadInit, opad, w);

  const msg0 = utf8Bytes_(password);
  const inner0Len = 64 + msg0.length;
  const inner0Total = ((inner0Len + 9 + 63) >> 6) << 6;
  const inner0Pad = new Uint8Array(inner0Total - 64);
  inner0Pad.set(msg0);
  inner0Pad[msg0.length] = 0x80;
  const bitLen0Lo = (inner0Len * 8) >>> 0;
  const bitLen0Hi = Math.floor((inner0Len * 8) / 0x100000000);
  inner0Pad[inner0Pad.length - 8] = (bitLen0Hi >>> 24) & 0xff;
  inner0Pad[inner0Pad.length - 7] = (bitLen0Hi >>> 16) & 0xff;
  inner0Pad[inner0Pad.length - 6] = (bitLen0Hi >>> 8) & 0xff;
  inner0Pad[inner0Pad.length - 5] = bitLen0Hi & 0xff;
  inner0Pad[inner0Pad.length - 4] = (bitLen0Lo >>> 24) & 0xff;
  inner0Pad[inner0Pad.length - 3] = (bitLen0Lo >>> 16) & 0xff;
  inner0Pad[inner0Pad.length - 2] = (bitLen0Lo >>> 8) & 0xff;
  inner0Pad[inner0Pad.length - 1] = bitLen0Lo & 0xff;

  const innerState = new Int32Array(8);
  const outerState = new Int32Array(8);
  innerState.set(ipadInit);
  for (let off = 0; off < inner0Pad.length; off += 64) {
    sha256Compress_(innerState, inner0Pad.subarray(off, off + 64), w);
  }

  const outerBlock = new Uint8Array(64);
  outerBlock[32] = 0x80;
  outerBlock[62] = 0x03;
  const innerBlock = new Uint8Array(64);
  innerBlock[44] = 0x80;
  innerBlock[62] = 0x03;
  innerBlock[63] = 0x60;
  const digestBytes = new Uint8Array(32);

  function finishOuter() {
    for (let i = 0; i < 8; i++) {
      const v = innerState[i];
      outerBlock[i * 4] = (v >>> 24) & 0xff;
      outerBlock[i * 4 + 1] = (v >>> 16) & 0xff;
      outerBlock[i * 4 + 2] = (v >>> 8) & 0xff;
      outerBlock[i * 4 + 3] = v & 0xff;
    }
    outerState.set(opadInit);
    sha256Compress_(outerState, outerBlock, w);
    for (let i = 0; i < 8; i++) {
      const v = outerState[i];
      digestBytes[i * 4] = (v >>> 24) & 0xff;
      digestBytes[i * 4 + 1] = (v >>> 16) & 0xff;
      digestBytes[i * 4 + 2] = (v >>> 8) & 0xff;
      digestBytes[i * 4 + 3] = v & 0xff;
    }
  }

  finishOuter();
  for (let round = 1; round < CONFIG.PASSWORD_ITERATIONS; round++) {
    let p = 0;
    for (let i = 0; i < 30; i += 3) {
      const n = (digestBytes[i] << 16) | (digestBytes[i + 1] << 8) | digestBytes[i + 2];
      innerBlock[p++] = B64_CHARS_.charCodeAt((n >>> 18) & 63);
      innerBlock[p++] = B64_CHARS_.charCodeAt((n >>> 12) & 63);
      innerBlock[p++] = B64_CHARS_.charCodeAt((n >>> 6) & 63);
      innerBlock[p++] = B64_CHARS_.charCodeAt(n & 63);
    }
    const nLast = (digestBytes[30] << 16) | (digestBytes[31] << 8);
    innerBlock[p++] = B64_CHARS_.charCodeAt((nLast >>> 18) & 63);
    innerBlock[p++] = B64_CHARS_.charCodeAt((nLast >>> 12) & 63);
    innerBlock[p++] = B64_CHARS_.charCodeAt((nLast >>> 6) & 63);
    innerBlock[p++] = 61;
    innerState.set(ipadInit);
    sha256Compress_(innerState, innerBlock, w);
    finishOuter();
  }

  let hex = "";
  for (let i = 0; i < 32; i++) {
    hex += (digestBytes[i] < 16 ? "0" : "") + digestBytes[i].toString(16);
  }
  return hex;
}
function verifyPassword_(salt,password) {
  const old=sha256_(salt+password);
  // Support the previous 64-char legacy hash for one successful-login upgrade.
  return hashPassword_(salt,password); // new KDF; legacy comparison handled below by caller extension
}
function recordLoginFailure_(key,cache) {
  // Cache entries expire automatically after 15 minutes; there is no permanent account lock.
  const lock = LockService.getScriptLock();
  if (lock.tryLock(1500)) {
    try {
      const n = Number(cache.get(key) || 0) + 1;
      cache.put(key, String(n), 900);
    } finally {
      lock.releaseLock();
    }
  } else {
    const n = Number(cache.get(key) || 0) + 1;
    cache.put(key, String(n), 900);
  }
}
function constantTimeEqual_(a,b) {
  a=String(a);b=String(b);let diff=a.length^b.length;
  const n=Math.max(a.length,b.length);for(let i=0;i<n;i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
  return diff===0;
}
function randomHex_(n) {return bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,Utilities.getUuid()+Utilities.getUuid()).slice(0,n));}
function bytesToHex_(bytes){return bytes.map(b=>("0"+((b+256)%256).toString(16)).slice(-2)).join("");}
function sha256_(v){return bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(v),Utilities.Charset.UTF_8));}
function validatePassword_(p){if(p.length<12||p.length>128||!/[a-z]/.test(p)||!/[A-Z]/.test(p)||!/[0-9]/.test(p)||!/[^A-Za-z0-9]/.test(p))throw new Error("Password must be 12–128 characters and include upper/lowercase letters, a number and a symbol.");}
function cleanText_(v,max){return String(v||"").trim().replace(/[<>]/g,"").slice(0,max);}
function cleanEmail_(v){const s=normalizeEmail_(v);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))throw new Error("Enter a valid email address.");return s;}
function normalizeEmail_(v){return String(v==null?"":v).trim().toLowerCase();}
function normalizeLogin_(v){return String(v==null?"":v).trim().toLowerCase();}
function normalizeSociety_(v){return String(v==null?"":v).trim().toUpperCase();}
function normalizeRole_(v){const s=String(v==null?"":v).trim().toLowerCase();if(s==="admin")return "Admin";if(s==="committee")return "Committee";if(s==="accountant")return "Accountant";if(s==="resident")return "Resident";return "";}
function ensureHeaders_(sh,headers){
  const last=sh.getLastColumn(), existing=last?sh.getRange(1,1,1,last).getValues()[0].map(String):[];
  if(!last){sh.getRange(1,1,1,headers.length).setValues([headers]);invalidateExecSheetCache_(sh);return;}
  let changed=false;
  headers.forEach(h=>{if(existing.indexOf(h)<0){existing.push(h);changed=true;}});
  if(changed){sh.getRange(1,1,1,existing.length).setValues([existing]);invalidateExecSheetCache_(sh);}
}
function setCell_(sh,row,header,value){
  const headers=headerMap_(sh);
  const col=headers.indexOf(header);if(col<0)throw new Error("Missing user column: "+header);
  sh.getRange(row,col+1).setValue(value);
  invalidateExecSheetCache_(sh);
}
function appendObject_(sh,obj){
  const headers=headerMap_(sh);
  sh.appendRow(headers.map(h=>Object.prototype.hasOwnProperty.call(obj,h)?obj[h]:""));
  invalidateExecSheetCache_(sh);
}
function rawSheetValues_(sh){
  if(!sh)return[];
  const sk=sheetCacheId_(sh);
  if(sk&&_EXEC_CTX.depth>0&&_EXEC_CTX.rawValues[sk])return _EXEC_CTX.rawValues[sk];
  const vals=sh.getDataRange().getValues();
  if(sk&&_EXEC_CTX.depth>0){
    _EXEC_CTX.rawValues[sk]=vals;
    if(vals.length)_EXEC_CTX.headers[sk]=vals[0].map(h=>String(h).trim());
  }
  return vals;
}
function sheetObjects_(sh){
  if(!sh)return[];
  const sk=sheetCacheId_(sh);
  if(sk&&_EXEC_CTX.depth>0&&_EXEC_CTX.objects[sk])return _EXEC_CTX.objects[sk];
  const vals=rawSheetValues_(sh);
  if(vals.length<2)return[];
  const heads=vals[0].map(h=>String(h).trim()), out=[];
  for(let i=1;i<vals.length;i++){
    const r=vals[i];
    if(!r.some(v=>v!==""&&v!==null))continue;
    const o={__row:i+1};
    heads.forEach((h,j)=>{if(h)o[h]=r[j] instanceof Date?r[j].toISOString():r[j];});
    out.push(o);
  }
  if(sk&&_EXEC_CTX.depth>0)_EXEC_CTX.objects[sk]=out;
  return out;
}
function sheetObjectsRange_(sh,startRow,numRows){if(!numRows)return[];const heads=headerMap_(sh),vals=sh.getRange(startRow,1,numRows,heads.length).getValues(),out=[];for(let i=0;i<vals.length;i++){const r=vals[i];if(!r.some(v=>v!==""&&v!==null))continue;const o={__row:startRow+i};heads.forEach((h,j)=>{if(h)o[h]=r[j] instanceof Date?r[j].toISOString():r[j];});out.push(o);}return out;}
function parseJsonArray_(v){try{const a=JSON.parse(String(v||"[]"));return Array.isArray(a)?a:[];}catch(e){return[];}}
function audit_(s,action,id,remarks){
  try{const ss=openSsCached_(s.databaseId),sh=ss.getSheetByName("Audit Log");if(sh){sh.appendRow([Utilities.getUuid(),s.userId,action,"User Management",id,"", "",new Date(),remarks]);invalidateExecSheetCache_(sh);}}catch(e){}
}
function nextReceipt_(sh){return "RCT-"+String(Math.max(sh.getLastRow(),1)).padStart(6,"0");}
function resolveUserNameMap_(ss, societyCode) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "USER_NAMES_" + sha256_(String(societyCode || "").trim().toUpperCase());
  let nameMap = null;
  const cached = cache.get(cacheKey);
  if (cached) {
    try { nameMap = JSON.parse(cached); } catch (e) { cache.remove(cacheKey); }
  }
  if (!nameMap) {
    nameMap = {};
    try {
      const umSh = ss && ss.getSheetByName("User Master & Role Management");
      if (umSh && umSh.getLastRow() >= 2) {
        sheetObjects_(umSh).forEach(u => {
          const uid = String(rowField_(u, ["UserID", "User_ID", "Access_ID"]) || "").trim().toUpperCase();
          const name = String(u.Full_Name || "").trim();
          if (uid && name) nameMap[uid] = name;
        });
      }
    } catch (e) {}
    try {
      const code = normalizeSociety_(societyCode);
      if (code) {
        const master = openSsCached_(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
        const uaSh = master && master.getSheetByName("Society User Access");
        if (uaSh && uaSh.getLastRow() >= 2) {
          findRowsByHeaderValue_(uaSh, "Society_Code", code).forEach(u => {
            const uid = String(rowField_(u, ["UserID", "User_ID", "Access_ID"]) || "").trim().toUpperCase();
            const name = String(u.Full_Name || "").trim();
            if (uid && name && !nameMap[uid]) nameMap[uid] = name;
          });
        }
      }
    } catch (e) {}
    try {
      const serialized = JSON.stringify(nameMap);
      if (serialized.length < 50000) cache.put(cacheKey, serialized, 300);
    } catch (e) {}
  }
  return nameMap;
}
function enrichReceiptCreatorNames_(ss, societyCode, rows, allowBankDetails) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const includeBank = allowBankDetails !== false;
  const nameMap = resolveUserNameMap_(ss, societyCode);
  let receiptApprovalLogMap = null;
  const needsApprovalLookup = rows.some(r => r && !String(r.Approved_By_Name || "").trim() && !String(r.Approved_By || "").trim() && String(r.Transaction_ID || "").trim());
  if (needsApprovalLookup) {
    const cache = CacheService.getScriptCache();
    const ver = societyDataVersion_(societyCode);
    const logCacheKey = "RCT_APPR_LOG_" + ver + "_" + sha256_(String(societyCode || "").trim().toUpperCase());
    const cachedLog = cache.get(logCacheKey);
    if (cachedLog) {
      try { receiptApprovalLogMap = JSON.parse(cachedLog); } catch (e) { cache.remove(logCacheKey); }
    }
    if (!receiptApprovalLogMap) {
      receiptApprovalLogMap = {};
      try {
        const logSh = ss && ss.getSheetByName("Audit Log");
        if (logSh && logSh.getLastRow() >= 2) {
          const raw = rawSheetValues_(logSh);
          if (raw.length >= 2) {
            const heads = raw[0].map(h => String(h).trim());
            const modCol = heads.indexOf("Module_Name"), actCol = heads.indexOf("Action_Type"), recCol = heads.indexOf("Record_ID"), uidCol = heads.indexOf("UserID"), unameCol = heads.indexOf("User_Name");
            if (modCol >= 0 && actCol >= 0 && recCol >= 0) {
              for (let i = 1; i < raw.length; i++) {
                const row = raw[i];
                const mod = String(row[modCol] || "").trim().toLowerCase();
                if (mod !== "fund inflow register" && mod !== "payments" && mod !== "receipts") continue;
                const act = String(row[actCol] || "").trim().toUpperCase();
                if (act !== "ALLOCATE" && act !== "CONFIRM" && act !== "APPROVE") continue;
                const recId = String(row[recCol] || "").trim().toUpperCase();
                if (!recId) continue;
                const uid = uidCol >= 0 ? String(row[uidCol] || "").trim() : "";
                const uname = unameCol >= 0 ? String(row[unameCol] || "").trim() : "";
                const resolved = (uid && nameMap[uid.toUpperCase()]) || uname || uid;
                if (resolved) receiptApprovalLogMap[recId] = { userId: uid, userName: resolved };
              }
            }
          }
        }
        try {
          const serializedLog = JSON.stringify(receiptApprovalLogMap);
          if (serializedLog.length < 85000) cache.put(logCacheKey, serializedLog, 300);
        } catch (e) {}
      } catch (e) {}
    }
  }
  let bankNameMap = null;
  const needsBankLookup = includeBank && rows.some(r => r && !String(r.Bank_Name || "").trim() && String(r.Bank_Account || "").trim());
  if (needsBankLookup && ss) {
    bankNameMap = {};
    try {
      const bankRows = cachedMasterSheetObjects_(ss, societyCode, "Bank Account Master", false);
      bankRows.forEach(b => {
        const bName = String(b.Bank_Name || b.Account_Name || "").trim();
        if (!bName) return;
        const bId = String(b.BankAccount_ID || "").trim().toUpperCase();
        const bAccNo = String(b.Account_Number || "").trim().toUpperCase();
        const bAccName = String(b.Account_Name || "").trim().toUpperCase();
        if (bId && !bankNameMap[bId]) bankNameMap[bId] = bName;
        if (bAccNo && !bankNameMap[bAccNo]) bankNameMap[bAccNo] = bName;
        if (bAccName && !bankNameMap[bAccName]) bankNameMap[bAccName] = bName;
      });
    } catch (e) {}
  }
  return rows.map(r => {
    if (!r) return r;
    const existingCreator = String(r.Created_By_Name || "").trim();
    const creatorId = String(r.Created_By || "").trim().toUpperCase();
    const creatorName = existingCreator || ((creatorId && nameMap[creatorId]) ? nameMap[creatorId] : "");

    const existingApproverName = String(r.Approved_By_Name || "").trim();
    let approverId = String(r.Approved_By || "").trim();
    let approverName = existingApproverName;
    if (!approverName && approverId) {
      approverName = nameMap[approverId.toUpperCase()] || approverId;
    }
    if (!approverName && receiptApprovalLogMap) {
      const txnKey = String(r.Transaction_ID || "").trim().toUpperCase();
      const logHit = txnKey ? receiptApprovalLogMap[txnKey] : null;
      if (logHit) {
        if (!approverId && logHit.userId) approverId = logHit.userId;
        approverName = logHit.userName;
      }
    }
    if (!approverName && String(r.Receipt_Status || "").trim().toLowerCase() === "confirmed") {
      approverName = creatorName || String(r.Created_By || "").trim();
      if (!approverId && r.Created_By) approverId = String(r.Created_By).trim();
    }

    const patch = {};
    const existingFlat = String(r.Flat_No || "").trim();
    if (!existingFlat) {
      const resolvedFlat = String(rowField_(r, ["Flat_No", "Flat No.", "Flat No", "Flat_Number"]) || "").trim();
      if (resolvedFlat) patch.Flat_No = resolvedFlat;
    }
    const existingOwnerName = String(r.Owner_Name || "").trim();
    if (!existingOwnerName) {
      const resolvedOwnerName = String(rowField_(r, ["Owner_Name", "Owner Name"]) || "").trim();
      if (resolvedOwnerName) patch.Owner_Name = resolvedOwnerName;
    }
    if (!existingCreator && creatorName) patch.Created_By_Name = creatorName;
    if (!String(r.Approved_By || "").trim() && approverId) patch.Approved_By = approverId;
    if (!existingApproverName && approverName) patch.Approved_By_Name = approverName;

    if (!includeBank) {
      if (r.Bank_Account !== undefined && r.Bank_Account !== "") patch.Bank_Account = "";
      if (r.Bank_Name !== undefined && r.Bank_Name !== "") patch.Bank_Name = "";
    } else {
      const existingBankName = String(r.Bank_Name || "").trim();
      const bankKey = String(r.Bank_Account || "").trim().toUpperCase();
      const resolvedBankName = existingBankName || ((bankNameMap && bankKey && bankNameMap[bankKey]) ? bankNameMap[bankKey] : "");
      if (!existingBankName && resolvedBankName) patch.Bank_Name = resolvedBankName;
    }
    return Object.keys(patch).length ? Object.assign({}, r, patch) : r;
  });
}
function enrichInvoiceUserNames_(ss, societyCode, rows) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const nameMap = resolveUserNameMap_(ss, societyCode);
  return rows.map(r => {
    if (!r) return r;
    const existingCreator = String(r.Created_By_Name || "").trim();
    const creatorId = String(r.Created_By || "").trim().toUpperCase();
    const creatorName = existingCreator || ((creatorId && nameMap[creatorId]) ? nameMap[creatorId] : "");

    const existingApprover = String(r.Approved_By_Name || "").trim();
    const approverId = String(r.Approved_By || "").trim().toUpperCase();
    const approverName =
      existingApprover ||
      (approverId ? (nameMap[approverId] || String(r.Approved_By || "").trim()) : "") ||
      creatorName ||
      String(r.Created_By || "").trim();

    const patch = {};
    if (!existingCreator && creatorName) patch.Created_By_Name = creatorName;
    if (!existingApprover && approverName) patch.Approved_By_Name = approverName;
    return Object.keys(patch).length ? Object.assign({}, r, patch) : r;
  });
}
function enrichBillAllocationInvoiceMeta_(ss, rows, preloadedInvoices) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const norm = v => String(v == null ? "" : v).trim().toUpperCase();
  const invById = {};
  const invByNum = {};
  const indexInvoice = (inv) => {
    if (!inv) return;
    const iid = norm(rowField_(inv, ["InvoiceID", "Invoice_ID"]));
    const inum = norm(rowField_(inv, ["Invoice_Number", "Invoice_No"]));
    if (iid && !invById[iid]) invById[iid] = inv;
    if (inum && !invByNum[inum]) invByNum[inum] = inv;
  };
  if (Array.isArray(preloadedInvoices)) {
    preloadedInvoices.forEach(indexInvoice);
  }
  const hasMissing = rows.some(r => {
    if (!r || isExcludedAllocationRow_(r)) return false;
    const iid = norm(rowField_(r, ["InvoiceID", "Invoice_ID"]));
    const inum = norm(rowField_(r, ["Invoice_Number", "Invoice_No"]));
    return !((iid && invById[iid]) || (inum && invByNum[inum]));
  });
  if (hasMissing && ss) {
    const invSheet = ss.getSheetByName("Invoice_Register") || ss.getSheetByName("Invoice Register");
    if (invSheet) {
      const propColIdx = headerColumnIndex_(headerMap_(invSheet), "PropertyID");
      const propIds = Array.from(new Set(rows.map(r => String(rowField_(r, ["PropertyID", "Property_ID", "Property ID"]) || "").trim()).filter(Boolean)));
      if (propColIdx >= 0 && propIds.length > 0 && propIds.length <= 5) {
        propIds.forEach(pid => findRowsByHeaderValue_(invSheet, "PropertyID", pid).forEach(indexInvoice));
        const stillMissing = rows.some(r => {
          if (!r || isExcludedAllocationRow_(r)) return false;
          const iid = norm(rowField_(r, ["InvoiceID", "Invoice_ID"]));
          const inum = norm(rowField_(r, ["Invoice_Number", "Invoice_No"]));
          return !((iid && invById[iid]) || (inum && invByNum[inum]));
        });
        if (stillMissing) sheetObjects_(invSheet).forEach(indexInvoice);
      } else {
        sheetObjects_(invSheet).forEach(indexInvoice);
      }
    }
  }
  return rows.map(r => {
    if (!r || isExcludedAllocationRow_(r)) return r;
    const iid = norm(rowField_(r, ["InvoiceID", "Invoice_ID"]));
    const inum = norm(rowField_(r, ["Invoice_Number", "Invoice_No"]));
    const matched = (iid && invById[iid]) || (inum && invByNum[inum]) || null;
    if (!matched) return r;
    const patch = {};
    const invNo = String(rowField_(matched, ["Invoice_Number", "Invoice_No"]) || "").trim();
    const periodFrom = rowField_(matched, ["Bill_Period_From", "Billing_Period_From", "Period_From"]);
    const periodTo = rowField_(matched, ["Bill_Period_To", "Billing_Period_To", "Period_To"]);
    const purpose = String(rowField_(matched, ["Purpose", "Invoice_Purpose"]) || "").trim();
    if (!String(rowField_(r, ["Invoice_Number", "Invoice_No"]) || "").trim() && invNo) patch.Invoice_Number = invNo;
    if ((r.Bill_Period_From === undefined || r.Bill_Period_From === null || String(r.Bill_Period_From).trim() === "") && periodFrom !== "" && periodFrom !== undefined && periodFrom !== null) patch.Bill_Period_From = periodFrom;
    if ((r.Bill_Period_To === undefined || r.Bill_Period_To === null || String(r.Bill_Period_To).trim() === "") && periodTo !== "" && periodTo !== undefined && periodTo !== null) patch.Bill_Period_To = periodTo;
    if (!String(r.Purpose || "").trim() && purpose) patch.Purpose = purpose;
    return Object.keys(patch).length ? Object.assign({}, r, patch) : r;
  });
}
function receiptVerificationDigest_(societyCode, receiptNo, receiptDateStr, amountNum, flatNo) {
  const payload = [
    String(societyCode || "").trim().toUpperCase(),
    String(receiptNo || "").trim().toUpperCase(),
    String(receiptDateStr || "").trim(),
    Number(amountNum || 0).toFixed(2),
    String(flatNo || "").trim().toUpperCase()
  ].join("|");
  return sha256_(payload).slice(0, 16);
}
function verifyReceiptPublic_(p) {
  const societyCode = normalizeSociety_(p.societyCode || "");
  const receiptNo = cleanText_(p.receiptNo || "", 80);
  const v = cleanText_(p.v || "", 32);
  if (!societyCode || !receiptNo) {
    return json_({ status: "error", code: "VALIDATION_ERROR", message: "Society Code and Receipt Number are required." });
  }
  const master = SpreadsheetApp.openById(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID"));
  const societySheet = master.getSheetByName("Society Master");
  if (!societySheet) return json_({ status: "error", message: "Society Master unavailable." });
  const societies = findRowsByHeaderValue_(societySheet, "Society_Code", societyCode);
  const society = societies[0];
  if (societies.length !== 1 || !society || String(society.Society_Status || "").trim().toLowerCase() !== "active") {
    return json_({ status: "error", code: "NOT_FOUND", message: "Society not found or inactive." });
  }
  const dbId = society.Database_ID || society.Database_Spreadsheet_ID || society["Database Spreadsheet ID"];
  if (!dbId) return json_({ status: "error", message: "Society database not configured." });
  const ss = SpreadsheetApp.openById(String(dbId));
  const recSh = ss.getSheetByName("Fund Inflow Register");
  if (!recSh) return json_({ status: "error", message: "Receipt register not found." });
  const matches = findRowsByHeaderValue_(recSh, "Receipt_Number", receiptNo);
  const rec = matches[0];
  if (!rec) return json_({ status: "error", code: "NOT_FOUND", message: "Receipt not found." });
  const receiptDateStr = String(rec.Date_Of_Received || "").slice(0, 10);
  const amountNum = fundMoney_(rec.Received_Amount || 0);
  const flatNo = String(rec.Flat_No || rec.PropertyID || "").trim();
  const expectedDigest = receiptVerificationDigest_(societyCode, rec.Receipt_Number || receiptNo, receiptDateStr, amountNum, flatNo);
  if (!v || !constantTimeEqual_(v.toLowerCase(), expectedDigest.toLowerCase())) {
    return json_({ status: "error", code: "VALIDATION_ERROR", message: "Verification code mismatch for this receipt." });
  }
  return json_({
    status: "success",
    verified: true,
    receipt: {
      societyName: String(society.Society_Name || "").trim(),
      receiptNumber: String(rec.Receipt_Number || receiptNo).trim(),
      receiptDate: receiptDateStr,
      receiptStatus: String(rec.Receipt_Status || "").trim(),
      flatNumber: flatNo,
      amountReceived: amountNum
    }
  });
}
function errorCode_(e){const m=String(e&&e.message||e).toLowerCase();if(m.includes("too many sign-in attempts")||m.includes("please wait before requesting"))return "RATE_LIMITED";if(m.includes("daily email quota"))return "EMAIL_QUOTA_EXCEEDED";if(m.includes("unable to send verification email"))return "MAIL_DELIVERY_FAILED";if(m.includes("already been used"))return "OTP_ALREADY_USED";if(m.includes("verification code has expired"))return "OTP_EXPIRED";if(m.includes("incorrect verification code"))return "INVALID_OTP";if(m.includes("permission denied")||m.includes("access denied"))return "PERMISSION_DENIED";if(m.includes("invalid or inactive propertyid")||m.includes("invalid or inactive ownership_id")||m.includes("ownership mapping not found or inactive"))return "VALIDATION_ERROR";if(m.includes("session")||m.includes("authentication")||m.includes("inactive")||m.includes("access has expired")||m.includes("not active yet")||m.includes("invalid credentials")||m.includes("unable to sign in")||m.includes("not authorized")||m.includes("resident profile not found"))return "AUTH_ERROR";if(m.includes("valid email")||m.includes("not assigned")||m.includes("missing")||m.includes("invalid")||m.includes("required")||m.includes("not found")||m.includes("already exists")||m.includes("not effective")||m.includes("assigned ownership_id")||m.includes("linked property")||m.includes("ownership mapping")||m.includes("mapping conflict")||m.includes("multiple current ownership")||m.includes("does not match")||m.includes("does not belong"))return "VALIDATION_ERROR";return "SERVER_ERROR";}
function safeError_(e){const m=String(e&&e.message||e);return m.length>250?m.slice(0,250):m;}
function json_(obj){return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);}

/** One-time helper for first Admin bootstrap only. Set temporary values, run, then remove them. */
function authorizeRequiredServices() {
  SpreadsheetApp.openById(getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID")).getName();
  DriveApp.getFolderById(getConfigValue_("DEFAULT_DRIVE_FOLDER_ID")).getName();
  MailApp.getRemainingDailyQuota();
  Logger.log("Spreadsheet, Drive and Mail permissions authorized.");
}

/**
 * Bootstrap is intentionally disabled because SO001 already has an Active Admin.
 * Do not run this to reset an existing account.
 */
function bootstrapFirstAdmin() {
  throw new Error("An Active Admin already exists. Use resetExistingAdminPasswordOnce() to reset its password.");
}

/**
 * ONE-TIME ADMIN PASSWORD RESET for the existing SO001 Admin.
 *
 * Before running:
 * 1) Replace the placeholder below with a new unique password.
 * 2) Save the project.
 * 3) Select resetExistingAdminPasswordOnce in the function dropdown and Run.
 * 4) After SUCCESS, remove this helper and deploy a new version.
 *
 * Never share the password, Password_Salt or Password_Hash.
 */
function resetExistingAdminPasswordOnce() {
  const societyCode = "SO001";
  const loginId = "admin";
  const newPassword = "REPLACE_WITH_YOUR_OWN_STRONG_PASSWORD";

  if (newPassword === "REPLACE_WITH_YOUR_OWN_STRONG_PASSWORD") {
    throw new Error("First set your own new password inside resetExistingAdminPasswordOnce().");
  }

  validatePassword_(newPassword);

  const result = societyAndUsers_(societyCode);
  const matches = result.rows.filter(r =>
    normalizeLogin_(r.Login_ID) === normalizeLogin_(loginId) &&
    String(r.Role || "").trim().toLowerCase() === "admin" &&
    String(r.Account_Status || "").trim().toLowerCase() === "active"
  );

  if (matches.length !== 1) {
    throw new Error("Expected exactly one Active Admin for SO001/admin; found " + matches.length + ".");
  }

  const user = matches[0];
  const newSalt = randomHex_(24);
  const newHash = hashPassword_(newSalt, newPassword);

  setCell_(result.usersSheet, user.__row, "Password_Salt", newSalt);
  setCell_(result.usersSheet, user.__row, "Password_Hash", newHash);
  setCell_(result.usersSheet, user.__row, "Password_Changed_At", new Date());

  Logger.log("SUCCESS: Existing Admin password reset.");
  Logger.log("Society Code: " + societyCode);
  Logger.log("Login ID: " + loginId);
}

/**
 * Safe diagnostic: logs account metadata only, never password or hash values.
 * Run this if the reset helper reports that it cannot find exactly one Admin.
 */
function diagnoseExistingAdminRecord() {
  const societyCode = "SO001";
  const loginId = "admin";
  const result = societyAndUsers_(societyCode);

  const matches = result.rows.filter(r =>
    normalizeLogin_(r.Login_ID) === normalizeLogin_(loginId)
  );

  Logger.log("Society Code: " + societyCode);
  Logger.log("Matching Login ID rows: " + matches.length);

  matches.forEach((r, i) => {
    Logger.log("Record " + (i + 1) +
      " | Role=" + String(r.Role || "").trim() +
      " | Account_Status=" + String(r.Account_Status || "").trim() +
      " | Password_Salt present=" + Boolean(r.Password_Salt) +
      " | Password_Hash present=" + Boolean(r.Password_Hash) +
      " | Sheet row=" + r.__row);
  });
}


/**
 * Owner-run Central Master backup. Run manually from Apps Script, not from the
 * society web app. Requires CENTRAL_MASTER_SPREADSHEET_ID and
 * DEFAULT_DRIVE_FOLDER_ID Script Properties. Restore is a manual owner action.
 */
function backupCentralMasterManual() {
  const centralId=getConfigValue_("CENTRAL_MASTER_SPREADSHEET_ID");
  const root=DriveApp.getFolderById(getConfigValue_("DEFAULT_DRIVE_FOLDER_ID"));
  if(root.getSharingAccess()!==DriveApp.Access.PRIVATE)throw new Error("Backup root folder must be private.");
  const source=DriveApp.getFileById(centralId);
  const stamp=Utilities.formatDate(new Date(),Session.getScriptTimeZone(),"yyyyMMdd_HHmmss");
  const copy=source.makeCopy("ABAS_CENTRAL_MASTER_BACKUP_"+stamp,root);
  copy.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
  Logger.log("Central Master backup created: "+copy.getName()+" | File ID: "+copy.getId());
}

/**
 * Translates a society notice into English or an Indian Constitutional language
 * via Apps Script LanguageApp when static hosting falls back to Google Apps Script.
 */
function translateNotice_(session, body) {
  requirePermission_(session, "Notices", "Can_View");
  const allowedTargets = {
    en: "en",
    as: "as",
    bn: "bn",
    brx: "brx",
    doi: "doi",
    gu: "gu",
    hi: "hi",
    kn: "kn",
    ks: "ks",
    kok: "gom",
    gom: "gom",
    mai: "mai",
    ml: "ml",
    mni: "mni-Mtei",
    "mni-mtei": "mni-Mtei",
    mr: "mr",
    ne: "ne",
    or: "or",
    pa: "pa",
    sa: "sa",
    sat: "sat",
    sd: "sd",
    ta: "ta",
    te: "te",
    ur: "ur",
  };
  const requestedRaw = cleanText_(body.targetLanguage || "", 24).toLowerCase();
  const targetIso = allowedTargets[requestedRaw];
  if (!targetIso) {
    throw new Error("Unsupported notice language selected.");
  }
  const title = cleanText_(body.title || "", 500);
  const description = String(body.description || "").trim().slice(0, 8000);
  const category = cleanText_(body.category || "", 120);
  if (!description) {
    throw new Error("Notice description is empty.");
  }
  const translateSafe = function (text) {
    if (!text) return "";
    return LanguageApp.translate(text, "", targetIso);
  };
  return json_({
    status: "success",
    engine: "apps-script",
    targetLanguage: requestedRaw,
    translatedTitle: title,
    translatedDescription: translateSafe(description),
    translatedCategory: category,
  });
}
