/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OwnershipHistory, PropertyMaster, UserRole } from '../types/database';

export const ADMIN_PREVIEW_ROLES: UserRole[] = ['Admin', 'Accountant', 'Committee', 'Resident'];

export function getPreviewableRolesForUser(actualRole: UserRole | string): UserRole[] {
  if (actualRole === 'Admin') return [...ADMIN_PREVIEW_ROLES];
  if (actualRole === 'Accountant') return ['Accountant', 'Resident'];
  if (actualRole === 'Committee') return ['Committee', 'Resident'];
  return ['Resident'];
}

export function canSwitchToPreviewRole(
  actualRole: UserRole | string,
  targetRole: UserRole | string,
  hasLinkedProperty: boolean
): boolean {
  if (targetRole === actualRole) return true;
  if (actualRole === 'Admin') {
    return ADMIN_PREVIEW_ROLES.includes(targetRole as UserRole);
  }
  if (actualRole === 'Accountant' || actualRole === 'Committee') {
    return targetRole === 'Resident' && hasLinkedProperty;
  }
  return false;
}

export function buildPreviewScopeSegment(
  actualRole: string | undefined,
  activeRole: string | undefined,
  previewPropertyId?: string | null
): string {
  const cleanActual = String(actualRole || '').trim();
  const cleanActive = String(activeRole || '').trim();
  if (!cleanActive || cleanActive === cleanActual) return '';
  if (cleanActive === 'Resident') {
    const cleanProp = String(previewPropertyId || '').trim().toUpperCase();
    return cleanProp ? `Resident:${cleanProp}` : 'Resident';
  }
  return cleanActive;
}

const normUpper = (value: unknown) => String(value ?? '').trim().toUpperCase();
const isCurrentOwnershipStatus = (status: unknown) => {
  const st = normUpper(status);
  return st === 'CURRENT' || st === 'ACTIVE';
};

export interface ResolveAdminResidentPreviewInput {
  actualRole: UserRole | string;
  activeRole: UserRole | string;
  currentUserPropertyId?: string | null;
  currentUserOwnershipId?: string | null;
  previewPropertyId?: string | null;
  societyProperties: PropertyMaster[];
  properties: PropertyMaster[];
  societyOwnerships: OwnershipHistory[];
  ownerships: OwnershipHistory[];
}

export function resolveAdminResidentPreviewTarget(input: ResolveAdminResidentPreviewInput): {
  propertyId: string;
  ownershipId: string;
} {
  const userPid = String(input.currentUserPropertyId || '').trim();
  const userOid = String(input.currentUserOwnershipId || '').trim();
  if (input.actualRole !== 'Admin' || input.activeRole !== 'Resident') {
    return { propertyId: userPid, ownershipId: userOid };
  }

  const propPool = input.societyProperties.length > 0 ? input.societyProperties : input.properties;
  const ownPool = input.societyOwnerships.length > 0 ? input.societyOwnerships : input.ownerships;

  const findBestOwnershipForProp = (propId: string): string => {
    const target = normUpper(propId);
    if (!target) return '';
    if (userPid && normUpper(userPid) === target && userOid) {
      return userOid;
    }
    const matching = ownPool.filter((o) => normUpper(o.PropertyID) === target);
    const current = matching.find((o) => isCurrentOwnershipStatus(o.Ownership_Status));
    return String(current?.Ownership_ID || matching[0]?.Ownership_ID || '').trim();
  };

  let resolvedPropertyId = '';
  const requestedPid = String(input.previewPropertyId || '').trim();
  if (requestedPid) {
    const matched = propPool.find((p) => normUpper(p.PropertyID) === normUpper(requestedPid));
    resolvedPropertyId = matched ? String(matched.PropertyID || '').trim() : (propPool.length === 0 ? requestedPid : '');
  }

  if (!resolvedPropertyId && userPid) {
    const matchedUserProp = propPool.find((p) => normUpper(p.PropertyID) === normUpper(userPid));
    resolvedPropertyId = matchedUserProp ? String(matchedUserProp.PropertyID || '').trim() : (propPool.length === 0 ? userPid : '');
  }

  if (!resolvedPropertyId && propPool.length > 0) {
    const activeProps = propPool.filter((p) => String(p.Property_Status || 'Active').trim().toLowerCase() === 'active');
    const searchPool = activeProps.length > 0 ? activeProps : propPool;
    const withCurrentOwn = searchPool.find((p) =>
      ownPool.some((o) => normUpper(o.PropertyID) === normUpper(p.PropertyID) && isCurrentOwnershipStatus(o.Ownership_Status))
    );
    const chosen = withCurrentOwn || searchPool[0];
    resolvedPropertyId = String(chosen?.PropertyID || '').trim();
  }

  const resolvedOwnershipId = resolvedPropertyId ? findBestOwnershipForProp(resolvedPropertyId) : '';
  return {
    propertyId: resolvedPropertyId,
    ownershipId: resolvedOwnershipId,
  };
}
