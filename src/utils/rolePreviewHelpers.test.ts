/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_PREVIEW_ROLES,
  buildPreviewScopeSegment,
  canSwitchToPreviewRole,
  getPreviewableRolesForUser,
  resolveAdminResidentPreviewTarget,
} from './rolePreviewHelpers';
import { buildScopeKey } from './localDataCache';
import type { OwnershipHistory, PropertyMaster } from '../types/database';

const makeProperty = (id: string, flatNo: string, status: PropertyMaster['Property_Status'] = 'Active'): PropertyMaster => ({
  PropertyID: id,
  Flat_No: flatNo,
  Block_Tower: 'A',
  Floor_No: 1,
  Property_Type: '2BHK',
  Carpet_Area: 850,
  Allocated_Common_Area: 150,
  Structural_Area: 1000,
  Super_Built_up_Area: 1100,
  Occupancy_Status: 'Self Occupied',
  Property_Status: status,
  Remarks: '',
  Created_By: 'USR-ADMIN',
  Created_At: '2026-04-01',
});

const makeOwnership = (
  ownershipId: string,
  propertyId: string,
  status: OwnershipHistory['Ownership_Status'] = 'Current'
): OwnershipHistory => ({
  Ownership_ID: ownershipId,
  PropertyID: propertyId,
  OwnerID: 'OWN-001',
  Ownership_Type: 'Sole',
  Ownership_Share: 100,
  Ownership_Start_Date: '2025-01-01',
  Ownership_End_Date: null,
  Ownership_Status: status,
  Municipality_Assessee_No: '',
  Municipality_Holding_No: '',
  Khatian: '',
  JL_No: '',
  Deed_No: '',
  Owner_Document: '',
  Remarks: '',
  Created_By: 'USR-ADMIN',
  Created_At: '2025-01-01',
});

test('getPreviewableRolesForUser returns expected roles per actualRole', () => {
  assert.deepEqual(getPreviewableRolesForUser('Admin'), ['Admin', 'Accountant', 'Committee', 'Resident']);
  assert.deepEqual(ADMIN_PREVIEW_ROLES, ['Admin', 'Accountant', 'Committee', 'Resident']);
  assert.deepEqual(getPreviewableRolesForUser('Accountant'), ['Accountant', 'Resident']);
  assert.deepEqual(getPreviewableRolesForUser('Committee'), ['Committee', 'Resident']);
  assert.deepEqual(getPreviewableRolesForUser('Resident'), ['Resident']);
});

test('canSwitchToPreviewRole allows Admin to view all 4 roles even without a personal flat', () => {
  for (const role of ['Admin', 'Accountant', 'Committee', 'Resident'] as const) {
    assert.equal(canSwitchToPreviewRole('Admin', role, false), true);
    assert.equal(canSwitchToPreviewRole('Admin', role, true), true);
  }
});

test('canSwitchToPreviewRole enforces RBAC for Committee, Accountant, and Resident', () => {
  // Committee & Accountant can only preview Resident if linked to a flat, never Admin or each other
  assert.equal(canSwitchToPreviewRole('Committee', 'Committee', false), true);
  assert.equal(canSwitchToPreviewRole('Committee', 'Resident', true), true);
  assert.equal(canSwitchToPreviewRole('Committee', 'Resident', false), false);
  assert.equal(canSwitchToPreviewRole('Committee', 'Admin', true), false);
  assert.equal(canSwitchToPreviewRole('Committee', 'Accountant', true), false);

  assert.equal(canSwitchToPreviewRole('Accountant', 'Accountant', false), true);
  assert.equal(canSwitchToPreviewRole('Accountant', 'Resident', true), true);
  assert.equal(canSwitchToPreviewRole('Accountant', 'Resident', false), false);
  assert.equal(canSwitchToPreviewRole('Accountant', 'Admin', true), false);
  assert.equal(canSwitchToPreviewRole('Accountant', 'Committee', true), false);

  // Resident cannot switch to any other role
  assert.equal(canSwitchToPreviewRole('Resident', 'Resident', true), true);
  assert.equal(canSwitchToPreviewRole('Resident', 'Admin', true), false);
  assert.equal(canSwitchToPreviewRole('Resident', 'Accountant', true), false);
  assert.equal(canSwitchToPreviewRole('Resident', 'Committee', true), false);
});

test('buildPreviewScopeSegment & buildScopeKey isolate cached entries by preview role and flat', () => {
  assert.equal(buildPreviewScopeSegment('Admin', 'Admin', 'PROP-101'), '');
  assert.equal(buildPreviewScopeSegment('Admin', 'Accountant', 'PROP-101'), 'Accountant');
  assert.equal(buildPreviewScopeSegment('Admin', 'Committee', ''), 'Committee');
  assert.equal(buildPreviewScopeSegment('Admin', 'Resident', 'prop-a102'), 'Resident:PROP-A102');

  const keyAdmin = buildScopeKey('SO001', 'USR-1', 'Admin', false, buildPreviewScopeSegment('Admin', 'Admin'));
  const keyAcc = buildScopeKey('SO001', 'USR-1', 'Accountant', false, buildPreviewScopeSegment('Admin', 'Accountant'));
  const keyCom = buildScopeKey('SO001', 'USR-1', 'Committee', false, buildPreviewScopeSegment('Admin', 'Committee'));
  const keyRes101 = buildScopeKey(
    'SO001',
    'USR-1',
    'Resident',
    true,
    buildPreviewScopeSegment('Admin', 'Resident', 'PROP-101')
  );
  const keyRes102 = buildScopeKey(
    'SO001',
    'USR-1',
    'Resident',
    true,
    buildPreviewScopeSegment('Admin', 'Resident', 'PROP-102')
  );

  const uniqueKeys = new Set([keyAdmin, keyAcc, keyCom, keyRes101, keyRes102]);
  assert.equal(uniqueKeys.size, 5);
});

test('resolveAdminResidentPreviewTarget preserves user IDs outside Admin Resident preview', () => {
  const props = [makeProperty('PROP-101', 'A-101'), makeProperty('PROP-102', 'A-102')];
  const owns = [makeOwnership('OWN-HIST-101', 'PROP-101'), makeOwnership('OWN-HIST-102', 'PROP-102')];

  assert.deepEqual(
    resolveAdminResidentPreviewTarget({
      actualRole: 'Admin',
      activeRole: 'Accountant',
      currentUserPropertyId: 'PROP-101',
      currentUserOwnershipId: 'OWN-HIST-101',
      previewPropertyId: 'PROP-102',
      societyProperties: props,
      properties: props,
      societyOwnerships: owns,
      ownerships: owns,
    }),
    { propertyId: 'PROP-101', ownershipId: 'OWN-HIST-101' }
  );

  assert.deepEqual(
    resolveAdminResidentPreviewTarget({
      actualRole: 'Committee',
      activeRole: 'Resident',
      currentUserPropertyId: 'PROP-101',
      currentUserOwnershipId: 'OWN-HIST-101',
      previewPropertyId: 'PROP-102',
      societyProperties: props,
      properties: props,
      societyOwnerships: owns,
      ownerships: owns,
    }),
    { propertyId: 'PROP-101', ownershipId: 'OWN-HIST-101' }
  );
});

test('resolveAdminResidentPreviewTarget selects requested flat, then user flat, then active flat with Current ownership', () => {
  const props = [
    makeProperty('PROP-INACTIVE', 'A-001', 'Inactive'),
    makeProperty('PROP-101', 'A-101', 'Active'),
    makeProperty('PROP-102', 'A-102', 'Active'),
  ];
  const owns = [
    makeOwnership('OWN-HIST-OLD', 'PROP-101', 'Transferred'),
    makeOwnership('OWN-HIST-102', 'PROP-102', 'Current'),
  ];

  // Explicit previewPropertyId wins when found
  assert.deepEqual(
    resolveAdminResidentPreviewTarget({
      actualRole: 'Admin',
      activeRole: 'Resident',
      currentUserPropertyId: 'PROP-102',
      currentUserOwnershipId: 'OWN-HIST-102',
      previewPropertyId: 'prop-101',
      societyProperties: props,
      properties: [],
      societyOwnerships: owns,
      ownerships: [],
    }),
    { propertyId: 'PROP-101', ownershipId: 'OWN-HIST-OLD' }
  );

  // Without previewPropertyId, prefers Admin's own linked flat if present
  assert.deepEqual(
    resolveAdminResidentPreviewTarget({
      actualRole: 'Admin',
      activeRole: 'Resident',
      currentUserPropertyId: 'PROP-101',
      currentUserOwnershipId: 'OWN-ADMIN-101',
      previewPropertyId: '',
      societyProperties: props,
      properties: [],
      societyOwnerships: owns,
      ownerships: [],
    }),
    { propertyId: 'PROP-101', ownershipId: 'OWN-ADMIN-101' }
  );

  // Admin without a personal flat auto-resolves to first Active flat with a Current ownership
  assert.deepEqual(
    resolveAdminResidentPreviewTarget({
      actualRole: 'Admin',
      activeRole: 'Resident',
      currentUserPropertyId: '',
      currentUserOwnershipId: '',
      previewPropertyId: '',
      societyProperties: props,
      properties: [],
      societyOwnerships: owns,
      ownerships: [],
    }),
    { propertyId: 'PROP-102', ownershipId: 'OWN-HIST-102' }
  );

  // Fallback when society has active properties but no ownership rows yet
  assert.deepEqual(
    resolveAdminResidentPreviewTarget({
      actualRole: 'Admin',
      activeRole: 'Resident',
      currentUserPropertyId: '',
      currentUserOwnershipId: '',
      previewPropertyId: '',
      societyProperties: [makeProperty('PROP-101', 'A-101', 'Active')],
      properties: [],
      societyOwnerships: [],
      ownerships: [],
    }),
    { propertyId: 'PROP-101', ownershipId: '' }
  );

  // Vacant/empty society returns empty strings safely
  assert.deepEqual(
    resolveAdminResidentPreviewTarget({
      actualRole: 'Admin',
      activeRole: 'Resident',
      currentUserPropertyId: '',
      currentUserOwnershipId: '',
      previewPropertyId: '',
      societyProperties: [],
      properties: [],
      societyOwnerships: [],
      ownerships: [],
    }),
    { propertyId: '', ownershipId: '' }
  );
});
