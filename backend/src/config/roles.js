// Admin RBAC. Routes check *permissions*, never role names, so roles can evolve.
export const ADMIN_ROLES = ['super_admin', 'music_manager', 'content_moderator', 'viewer'];

export const PERMISSIONS = {
  DASHBOARD_VIEW: 'dashboard:view',
  ANALYTICS_VIEW: 'analytics:view',
  MUSIC_VIEW: 'music:view',
  MUSIC_WRITE: 'music:write', // create/edit/upload/import
  MUSIC_DELETE: 'music:delete',
  MUSIC_PUBLISH: 'music:publish',
  CATALOG_WRITE: 'catalog:write', // artists, albums, genres, categories
  PLAYLISTS_MODERATE: 'playlists:moderate',
  USERS_VIEW: 'users:view',
  USERS_MANAGE: 'users:manage',
  STORAGE_VIEW: 'storage:view',
  STORAGE_MANAGE: 'storage:manage', // manual account selection, move between accounts
  ADMINS_MANAGE: 'admins:manage',
  SETTINGS_MANAGE: 'settings:manage',
  AUDIT_VIEW: 'audit:view',
};

const P = PERMISSIONS;
const viewer = [P.DASHBOARD_VIEW, P.ANALYTICS_VIEW, P.MUSIC_VIEW, P.STORAGE_VIEW];

export const ROLE_PERMISSIONS = {
  super_admin: Object.values(P),
  music_manager: [...viewer, P.MUSIC_WRITE, P.MUSIC_DELETE, P.MUSIC_PUBLISH, P.CATALOG_WRITE],
  content_moderator: [...viewer, P.MUSIC_PUBLISH, P.PLAYLISTS_MODERATE, P.USERS_VIEW, P.USERS_MANAGE],
  viewer,
};

export function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function hasPermission(role, permission) {
  return permissionsFor(role).includes(permission);
}
