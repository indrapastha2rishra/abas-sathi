export const AUTH_ROLES = ['Admin', 'Committee', 'Accountant', 'Resident'] as const;
export type AuthRole = typeof AUTH_ROLES[number];

export function isStrongPassword(value: string): boolean {
  return value.length >= 12 &&
    value.length <= 128 &&
    /[a-z]/.test(value) &&
    /[A-Z]/.test(value) &&
    /[0-9]/.test(value) &&
    /[^A-Za-z0-9]/.test(value);
}

export function normalizeAuthRole(value: unknown): AuthRole | '' {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (normalized === 'admin') return 'Admin';
  if (normalized === 'committee') return 'Committee';
  if (normalized === 'accountant') return 'Accountant';
  if (normalized === 'resident') return 'Resident';
  return '';
}

export function isAllowedAuthRole(value: unknown): value is AuthRole {
  return normalizeAuthRole(value) !== '';
}

export function isActiveAuthenticatedProfile(profile: any): boolean {
  return Boolean(
    profile &&
    String(profile.Account_Status || '').trim().toLowerCase() === 'active' &&
    isAllowedAuthRole(profile.Role) &&
    String(profile.UserID || '').trim()
  );
}

export type LoginLanguage = 'en' | 'bn';

export function formatFriendlyLoginError(error: unknown, language: LoginLanguage = 'en'): string {
  const bn = language === 'bn';
  const code = String((error as any)?.code || '').trim().toUpperCase();
  const message = String((error as any)?.message || '');
  const lower = message.toLowerCase();
  const retryable = Boolean((error as any)?.retryable);

  if (code === 'RATE_LIMITED' || /too many sign-in attempts/.test(lower)) {
    return bn
      ? 'অনেকবার লগইনের চেষ্টা করা হয়েছে। ১৫ মিনিট পরে আবার চেষ্টা করুন।'
      : 'Too many login attempts. Please wait 15 minutes and try again.';
  }

  if (/access has expired/.test(lower)) {
    return bn
      ? 'আপনার অ্যাকাউন্টের মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সঙ্গে যোগাযোগ করুন।'
      : 'Account access has expired. Please contact your society administrator.';
  }

  if (/not active yet/.test(lower)) {
    return bn
      ? 'আপনার অ্যাকাউন্ট এখনও সক্রিয় হয়নি। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সঙ্গে যোগাযোগ করুন।'
      : 'Account access is not active yet. Please contact your society administrator.';
  }

  if (/your account is inactive/.test(lower)) {
    return bn
      ? 'আপনার অ্যাকাউন্ট নিষ্ক্রিয় রয়েছে। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সঙ্গে যোগাযোগ করুন।'
      : 'Account is inactive. Please contact your society administrator.';
  }

  if (/role is not authorized/.test(lower)) {
    return bn
      ? 'এই অ্যাকাউন্টের ভূমিকা অনুমোদিত নয়। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সঙ্গে যোগাযোগ করুন।'
      : 'Your account role is not authorized. Please contact your society administrator.';
  }

  if (
    code === 'VALIDATION_ERROR' ||
    /mapping conflict|invalid or inactive propertyid|invalid or inactive ownership_id|does not belong to propertyid|does not match ownership_id|multiple current ownership|no active current ownership/.test(lower)
  ) {
    return bn
      ? 'ব্যবহারকারীর প্রোফাইল ও ফ্ল্যাট ম্যাপিং যাচাইয়ের জন্য অ্যাডমিনের অনুমোদন প্রয়োজন। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সঙ্গে যোগাযোগ করুন।'
      : 'User profile mapping requires administrator verification. Please contact your society administrator.';
  }

  if (code === 'PERMISSION_DENIED') {
    return bn
      ? 'এই অ্যাকাউন্টের জন্য প্রবেশাধিকার নেই। অনুগ্রহ করে সোসাইটি অ্যাডমিনের সঙ্গে যোগাযোগ করুন।'
      : 'Access denied for this account. Please contact your society administrator.';
  }

  if (code === 'AUTH_ERROR') {
    return bn
      ? 'সোসাইটি কোড, লগইন আইডি অথবা পাসওয়ার্ড সঠিক নয়।'
      : 'Invalid Society Code, Login ID or Password.';
  }

  if (code === 'TIMEOUT') {
    return bn
      ? 'সার্ভার থেকে উত্তর আসতে বেশি সময় লাগছে। কিছুক্ষণ অপেক্ষা করে আবার লগইন করার চেষ্টা করুন।'
      : 'The authentication service took too long to respond. Please try again shortly.';
  }

  if (code === 'INVALID_RESPONSE' || code === 'SERVER_ERROR' || code === 'NETWORK_ERROR' || retryable) {
    return bn
      ? 'লগইন পরিষেবা সাময়িকভাবে অনুপলব্ধ। কিছুক্ষণ পরে আবার চেষ্টা করুন।'
      : 'Authentication service temporarily unavailable. Please try again later.';
  }

  return bn
    ? 'লগইন সম্পন্ন করা যায়নি। আপনার তথ্য যাচাই করে আবার চেষ্টা করুন, অথবা সমস্যা অব্যাহত থাকলে সোসাইটি অ্যাডমিনের সঙ্গে যোগাযোগ করুন।'
    : 'Sign-in could not be completed. Please verify your details and try again, or contact your society administrator if the issue persists.';
}

export function isValidEmailAddress(email: string): boolean {
  const trimmed = String(email || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function formatFriendlyForgotPasswordError(
  error: unknown,
  language: LoginLanguage = 'en',
  phase: 'request' | 'verify' = 'request'
): string {
  const bn = language === 'bn';
  const code = String((error as any)?.code || '').trim().toUpperCase();
  const message = String((error as any)?.message || '');
  const lower = message.toLowerCase();
  const retryable = Boolean((error as any)?.retryable);

  if (code === 'OFFLINE') {
    return bn
      ? 'আপনি বর্তমানে অফলাইনে আছেন। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
      : 'You are currently offline. Please check your internet connection and try again.';
  }

  if (code === 'TIMEOUT') {
    return bn
      ? 'সার্ভার থেকে উত্তর আসতে বেশি সময় লাগছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।'
      : 'The password reset service took too long to respond. Please try again shortly.';
  }

  if (code === 'NETWORK_ERROR' || code === 'CONNECTION_CLOSED') {
    return bn
      ? 'সার্ভারের সঙ্গে সংযোগ করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
      : 'Could not reach the password reset service. Please check your internet connection and try again.';
  }

  if (code === 'RATE_LIMITED' || /please wait before requesting|too many/.test(lower)) {
    return bn
      ? 'অনুগ্রহ করে ৬০ সেকেন্ড অপেক্ষা করে আবার অনুরোধ করুন।'
      : 'Please wait for the cooldown timer before requesting another verification email.';
  }

  if (code === 'EMAIL_QUOTA_EXCEEDED' || /quota/.test(lower)) {
    return bn
      ? 'দৈনিক ইমেল কোটা শেষ হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন অথবা সোসাইটি অ্যাডমিনের সঙ্গে যোগাযোগ করুন।'
      : 'Daily email quota reached. Please try again later or contact your Society Admin.';
  }

  if (code === 'MAIL_DELIVERY_FAILED' || /unable to send verification email/.test(lower)) {
    return bn
      ? 'এই মুহূর্তে যাচাইকরণ ইমেল পাঠানো যায়নি। কিছুক্ষণ পরে আবার চেষ্টা করুন।'
      : 'Unable to send verification email right now. Please try again shortly.';
  }

  if (phase === 'verify') {
    if (code === 'OTP_ALREADY_USED' || /already been used/.test(lower)) {
      return bn
        ? 'এই যাচাইকরণ কোডটি ইতিমধ্যে ব্যবহৃত হয়েছে। নতুন কোড অনুরোধ করুন।'
        : 'This verification code has already been used. Please request a new code.';
    }
    if (code === 'OTP_EXPIRED' || /expired/.test(lower)) {
      return bn
        ? 'যাচাইকরণ কোডের মেয়াদ শেষ হয়ে গেছে। নতুন কোড অনুরোধ করুন।'
        : 'This verification code has expired. Please request a new code.';
    }
    if (code === 'INVALID_OTP' || /incorrect|invalid/.test(lower)) {
      return bn
        ? 'যাচাইকরণ কোডটি সঠিক নয়। ইমেলের কোডটি পরীক্ষা করুন অথবা নতুন কোড নিন।'
        : 'Invalid verification code. Please check the code from your email or request a new one.';
    }
    if (/too many incorrect attempts/.test(lower)) {
      return bn
        ? 'অনেকবার ভুল কোড দেওয়া হয়েছে। অনুগ্রহ করে নতুন কোড অনুরোধ করুন।'
        : 'Too many incorrect attempts. Please request a new verification code.';
    }
    return bn
      ? 'পাসওয়ার্ড পরিবর্তন করা যায়নি। অনুগ্রহ করে নতুন কোড নিয়ে আবার চেষ্টা করুন।'
      : 'Password reset could not be completed. Please request a new code and try again.';
  }

  if (/valid email/.test(lower)) {
    return bn
      ? 'সঠিক ইমেল ঠিকানা লিখুন।'
      : 'Enter a valid email address.';
  }

  if (code === 'INVALID_RESPONSE' || code === 'SERVER_ERROR' || retryable) {
    return bn
      ? 'পাসওয়ার্ড পুনরুদ্ধার পরিষেবা সাময়িকভাবে অনুপলব্ধ। কিছুক্ষণ পরে আবার চেষ্টা করুন।'
      : 'Password reset service is temporarily unavailable. Please try again later.';
  }

  return bn
    ? 'অনুরোধ সম্পন্ন করা যায়নি। কিছুক্ষণ পরে আবার চেষ্টা করুন।'
    : 'Unable to process your password reset request right now. Please try again later.';
}


