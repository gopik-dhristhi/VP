import { UserManager, WebStorageStateStore } from 'oidc-client-ts'

export const authManager = new UserManager({
  authority: import.meta.env.VITE_OIDC_AUTHORITY ?? 'http://localhost:8080/realms/dealer-catalog',
  client_id: import.meta.env.VITE_OIDC_CLIENT_ID ?? 'dealer-catalog-web',
  redirect_uri: window.location.origin,
  post_logout_redirect_uri: window.location.origin,
  response_type: 'code',
  scope: 'openid profile tenant-context',
  userStore: new WebStorageStateStore({ store: window.sessionStorage }),
})
