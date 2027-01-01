/** Annotate-mode view of the current hash route: state id, title, deep link. */

import { getClassroomPage } from '../fixtures/pages';
import { getPopupState } from '../fixtures/states';
import { classroomHash, popupHash, type Route } from '../hash';
import type { SimRouteKind } from './types';

export interface RouteMeta {
  kind: SimRouteKind;
  stateId: string;
  title: string;
  deepLink: string;
}

export function routeMeta(route: Route): RouteMeta {
  switch (route.kind) {
    case 'popup': {
      const state = getPopupState(route.stateId);
      return {
        kind: 'popup',
        stateId: route.stateId,
        title: state?.label ?? route.stateId,
        deepLink: popupHash(route.stateId),
      };
    }
    case 'classroom': {
      const page = getClassroomPage(route.pageId);
      const demo = route.params.get('demo') ?? undefined;
      // Demo variants (buttons/water-fill demos) key their notes separately
      // so a note pinned on the buttons demo never leaks onto the plain page.
      return {
        kind: 'classroom',
        stateId: demo ? `${route.pageId}?demo=${demo}` : route.pageId,
        title: page?.label ?? route.pageId,
        deepLink: window.location.hash || classroomHash(route.pageId, demo),
      };
    }
    default:
      return { kind: 'map', stateId: 'map', title: 'State map', deepLink: '#/' };
  }
}
