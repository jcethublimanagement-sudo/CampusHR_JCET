/**
 * Typed route definitions for all existing screens under `mobile/app/`.
 * Ensures `npm --prefix mobile run typecheck` has complete route coverage
 * even on fresh clones before `.expo/types/router.d.ts` is generated.
 */
import type * as Router from 'expo-router';

declare module 'expo-router' {
  export namespace ExpoRouter {
    type AppStaticRoutes =
      | '/'
      | '/_sitemap'
      | '/(auth)/login'
      | '/login'
      | '/(tabs)'
      | '/(tabs)/approvals'
      | '/approvals'
      | '/(tabs)/attendance'
      | '/attendance'
      | '/(tabs)/leave'
      | '/leave'
      | '/(tabs)/profile'
      | '/profile'
      | '/(tabs)/timetable'
      | '/timetable'
      | '/(tabs)/workload'
      | '/workload'
      | '/account-requests'
      | '/account-requests/[id]'
      | '/calendar'
      | '/circulars'
      | '/class-swaps'
      | '/documents'
      | '/documents/index'
      | '/exam-duty'
      | '/helpdesk'
      | '/leave/coverage'
      | '/leave/[id]'
      | `/leave/${string}`
      | '/notifications'
      | '/on-duty'
      | '/profile/attendance'
      | '/profile/details'
      | '/profile/leave'
      | '/profile/password'
      | '/profile/settings'
      | '/work-assignments';

    type RouteWithQuery<R extends string> = R | `${R}?${string}` | `${R}#${string}`;

    // T must match expo-router's own declaration for the interfaces to merge.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    export interface __routes<T extends string | object = string> {
      hrefInputParams:
        | { pathname: Router.RelativePathString; params?: Router.UnknownInputParams }
        | { pathname: Router.ExternalPathString; params?: Router.UnknownInputParams }
        | { pathname: AppStaticRoutes; params?: Router.UnknownInputParams };
      hrefOutputParams:
        | { pathname: Router.RelativePathString; params?: Router.UnknownOutputParams }
        | { pathname: Router.ExternalPathString; params?: Router.UnknownOutputParams }
        | { pathname: AppStaticRoutes; params?: Router.UnknownOutputParams };
      href:
        | Router.RelativePathString
        | Router.ExternalPathString
        | RouteWithQuery<AppStaticRoutes>
        | { pathname: Router.RelativePathString; params?: Router.UnknownInputParams }
        | { pathname: Router.ExternalPathString; params?: Router.UnknownInputParams }
        | { pathname: AppStaticRoutes; params?: Router.UnknownInputParams };
    }
  }
}
