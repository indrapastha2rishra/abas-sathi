import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFriendlyForgotPasswordError,
  isStrongPassword,
  isAllowedAuthRole,
  isActiveAuthenticatedProfile,
  isValidEmailAddress,
  normalizeAuthRole,
} from './authValidation';

test('strong password policy accepts a valid password', () => {
  assert.equal(isStrongPassword('Apartment#2026A'), true);
});

test('strong password policy rejects short or incomplete passwords', () => {
  assert.equal(isStrongPassword('shortA1!'), false);
  assert.equal(isStrongPassword('alllowercase123!'), false);
  assert.equal(isStrongPassword('UPPERCASE123!'), false);
  assert.equal(isStrongPassword('NoNumberPassword!'), false);
  assert.equal(isStrongPassword('NoSpecialCharacter123'), false);
  assert.equal(isStrongPassword('A'.repeat(129) + 'a1!'), false);
});

test('only the four supported roles are accepted and normalized cleanly', () => {
  for (const role of ['Admin', 'Committee', 'Accountant', 'Resident']) {
    assert.equal(isAllowedAuthRole(role), true);
  }
  assert.equal(normalizeAuthRole(' committee '), 'Committee');
  assert.equal(normalizeAuthRole('ACCOUNTANT'), 'Accountant');
  assert.equal(normalizeAuthRole('resident'), 'Resident');
  assert.equal(isAllowedAuthRole(' resident '), true);
  assert.equal(isAllowedAuthRole('SuperAdmin'), false);
  assert.equal(normalizeAuthRole('SuperAdmin'), '');
  assert.equal(isAllowedAuthRole(''), false);
});

test('authenticated profile must be active and have a supported role and user id', () => {
  assert.equal(isActiveAuthenticatedProfile({
    Account_Status: 'Active', Role: 'Admin', UserID: 'USR-1',
  }), true);
  assert.equal(isActiveAuthenticatedProfile({
    Account_Status: 'Active', Role: ' committee ', UserID: 'USR-2',
  }), true);
  assert.equal(isActiveAuthenticatedProfile({
    Account_Status: 'Inactive', Role: 'Admin', UserID: 'USR-1',
  }), false);
  assert.equal(isActiveAuthenticatedProfile({
    Account_Status: 'Active', Role: 'Unknown', UserID: 'USR-1',
  }), false);
  assert.equal(isActiveAuthenticatedProfile({
    Account_Status: 'Active', Role: 'Resident', UserID: '',
  }), false);
});

test('email validator rejects malformed addresses and accepts valid emails', () => {
  assert.equal(isValidEmailAddress('resident@example.com'), true);
  assert.equal(isValidEmailAddress('  admin+so001@society.org.in  '), true);
  assert.equal(isValidEmailAddress(''), false);
  assert.equal(isValidEmailAddress('not-an-email'), false);
  assert.equal(isValidEmailAddress('user@missingtld'), false);
  assert.equal(isValidEmailAddress('user name@example.com'), false);
});

test('forgot-password error formatter surfaces network, cooldown, expiry, and replay states without account enumeration', () => {
  assert.match(formatFriendlyForgotPasswordError({ code: 'OFFLINE' }, 'en', 'request'), /offline/i);
  assert.match(formatFriendlyForgotPasswordError({ code: 'TIMEOUT' }, 'en', 'request'), /too long to respond/i);
  assert.match(formatFriendlyForgotPasswordError({ code: 'NETWORK_ERROR' }, 'en', 'request'), /internet connection/i);
  assert.match(formatFriendlyForgotPasswordError({ code: 'RATE_LIMITED' }, 'en', 'request'), /cooldown/i);
  assert.match(formatFriendlyForgotPasswordError({ code: 'EMAIL_QUOTA_EXCEEDED' }, 'en', 'request'), /quota/i);
  assert.match(formatFriendlyForgotPasswordError({ code: 'OTP_EXPIRED' }, 'en', 'verify'), /expired/i);
  assert.match(formatFriendlyForgotPasswordError({ code: 'OTP_ALREADY_USED' }, 'en', 'verify'), /already been used/i);
  assert.match(formatFriendlyForgotPasswordError({ code: 'INVALID_OTP' }, 'en', 'verify'), /Invalid verification code/i);
});

