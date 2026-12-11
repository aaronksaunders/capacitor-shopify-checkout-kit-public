/**
 * Order history for the signed-in customer: a "where is my order" box, a search field, a sort picker
 * and the orders newest first (each with its first item's thumbnail when it has one), ten at a time with "Load more". Reached from Settings once someone is
 * signed in. All plugin calls and wording are in account/orders.ts (unit tested); this page only
 * lays them out. Changing the search or sort starts again from the first page, because a page cursor
 * only works with the query that produced it. The typed input (search, sort, order number) belongs to the customer who
 * typed it and the list and in-flight answers are dropped when the customer changes or signs out (`screenFor`,
 * `customerScope`), because Ionic keeps this screen mounted under Settings.
 */
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
  IonPage,
  IonSearchbar,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonThumbnail,
  IonTitle,
  IonToolbar,
  useIonRouter,
} from '@ionic/react';
import { receiptOutline } from 'ionicons/icons';
import { useCallback, useEffect, useRef, useState } from 'react';

import { customerScope, customerSession } from '../account/account';
import type { OrdersList, OrdersQuery, OrdersScreenState } from '../account/orders';
import {
  appendPage,
  cancelReasonLabel,
  describeOrdersError,
  formatOrderDate,
  loadOrders,
  orderStatusLabel,
  screenFor,
  trackOrder,
} from '../account/orders';
import { StateMessage } from '../components/StateMessage';
import type { FriendlyError } from '../lib/errors';
import { formatMoney } from '../lib/money';
import { useStore } from '../lib/store';

/** The sort choices offered, as a value for the picker. */
const SORTS: Record<string, Pick<OrdersQuery, 'sortBy' | 'reverse'>> = {
  newest: { sortBy: 'processedAt', reverse: true },
  oldest: { sortBy: 'processedAt', reverse: false },
  highest: { sortBy: 'total', reverse: true },
  lowest: { sortBy: 'total', reverse: false },
};

/** The route of one order's detail page. */
export function orderPath(orderId: string): string {
  return `/orders/${encodeURIComponent(orderId)}`;
}

/** The Orders screen. */
export function OrdersPage() {
  const router = useIonRouter();
  const session = useStore(customerSession);
  const scope = customerScope(session);
  const signedIn = scope !== 'signed-out';
  // The typed input belongs to the customer who typed it (`screenFor`): Ionic keeps this screen mounted under
  // Settings, so a different customer would otherwise inherit the search, sort and order number.
  const [held, setHeld] = useState<OrdersScreenState | undefined>();
  const { query, sort, number, lookupMessage } = screenFor(held, scope);
  /** Changes the input; `change` gets the input for the current customer, never a previous one's. */
  const update = (change: (current: OrdersScreenState) => Partial<OrdersScreenState>) =>
    setHeld((previous) => ({ ...screenFor(previous, scope), ...change(screenFor(previous, scope)), scope }));
  const [list, setList] = useState<OrdersList | undefined>();
  const [error, setError] = useState<FriendlyError | null>(null);
  const [loading, setLoading] = useState(false);
  /** Bumped for each query so a slow answer to an old one is dropped. */
  const generation = useRef(0);
  /** The customer scope the screen shows now; a "Track" answer for another scope is dropped. */
  const currentScope = useRef(scope);

  /** Reads the first page for `next`, or the following page when `more` is set. */
  const load = useCallback(async (next: OrdersScreenState['query'], more?: OrdersList) => {
    const run = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const page = await loadOrders(next, more?.endCursor);
      if (run === generation.current) setList(appendPage(more, page));
    } catch (caught) {
      console.warn('orders failed', (caught as { code?: string }).code);
      if (run === generation.current) setError(describeOrdersError(caught));
    } finally {
      if (run === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    currentScope.current = scope;
  }, [scope]);

  useEffect(() => {
    // A new query, or a different customer, must not see the old list or cursor. Bumping `generation` also drops
    // an answer still in flight for the previous customer or query.
    generation.current += 1;
    setList(undefined);
    setLoading(false);
    if (signedIn) void load(query);
  }, [scope, signedIn, query, load]);

  /** Looks the typed number up and opens that order, or says there is none. */
  const track = async () => {
    const startedFor = currentScope.current;
    update(() => ({ lookupMessage: null }));
    try {
      const tracking = await trackOrder(number.trim());
      // The customer signed out (or changed) while the lookup ran: its answer is not theirs to see.
      if (currentScope.current !== startedFor) return;
      if (tracking) router.push(orderPath(tracking.orderId));
      else update(() => ({ lookupMessage: `No order ${number.trim()} on your account.` }));
    } catch (caught) {
      if (currentScope.current === startedFor) update(() => ({ lookupMessage: describeOrdersError(caught).message }));
    }
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/settings" />
          </IonButtons>
          <IonTitle>Your orders</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {!signedIn ? (
          <StateMessage
            icon={receiptOutline}
            title="Sign in to see your orders"
            message="Sign in from Settings to see your order history."
            actionLabel="Open Settings"
            routerLink="/settings"
          />
        ) : (
          <>
            <IonList inset>
              <IonListHeader>
                <IonLabel>Where is my order?</IonLabel>
              </IonListHeader>
              <IonItem>
                <IonSearchbar
                  value={number}
                  placeholder="Order number, for example #1042"
                  inputmode="numeric"
                  onIonInput={(event) => update(() => ({ number: event.detail.value ?? '' }))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && number.trim()) void track();
                  }}
                />
                <IonButton slot="end" fill="clear" disabled={!number.trim()} onClick={() => void track()}>
                  Track
                </IonButton>
              </IonItem>
              {lookupMessage && (
                <IonItem>
                  <IonNote color="danger">{lookupMessage}</IonNote>
                </IonItem>
              )}
            </IonList>

            <IonSearchbar
              value={query.search}
              placeholder="Search your orders"
              debounce={400}
              onIonInput={(event) =>
                update((current) => ({ query: { ...current.query, search: event.detail.value ?? '' } }))
              }
            />
            <IonItem lines="none">
              <IonSelect
                label="Sort by"
                value={sort}
                onIonChange={(event) => {
                  const value = String(event.detail.value);
                  update((current) => ({ sort: value, query: { ...current.query, ...SORTS[value] } }));
                }}
              >
                <IonSelectOption value="newest">Newest first</IonSelectOption>
                <IonSelectOption value="oldest">Oldest first</IonSelectOption>
                <IonSelectOption value="highest">Highest total</IonSelectOption>
                <IonSelectOption value="lowest">Lowest total</IonSelectOption>
              </IonSelect>
            </IonItem>

            {error && !list?.orders.length ? (
              <StateMessage
                icon={receiptOutline}
                tone="error"
                title={error.title}
                message={error.message}
                actionLabel="Try again"
                onAction={() => void load(query, list)}
              />
            ) : list && list.orders.length === 0 ? (
              <StateMessage
                icon={receiptOutline}
                title="No orders found"
                message={query.search.trim() ? 'Nothing matches that search.' : "You haven't placed an order yet."}
              />
            ) : (
              <IonList inset>
                {list?.orders.map((order) => (
                  <IonItem key={order.id} button detail routerLink={orderPath(order.id)}>
                    {order.thumbnailUrl && (
                      <IonThumbnail slot="start">
                        <img src={order.thumbnailUrl} alt="" />
                      </IonThumbnail>
                    )}
                    <IonLabel>
                      <h3>{order.name}</h3>
                      <p>
                        {formatOrderDate(order.processedAt)} · {orderStatusLabel(order.status)}
                      </p>
                      {order.cancelReason && <p>{cancelReasonLabel(order.cancelReason)}</p>}
                    </IonLabel>
                    <IonNote slot="end">{formatMoney(order.total)}</IonNote>
                  </IonItem>
                ))}
              </IonList>
            )}
            {error && list && list.orders.length > 0 && (
              <IonItem lines="none">
                <IonNote color="danger" className="ion-text-wrap">
                  {error.title}. {error.message}
                </IonNote>
                <IonButton slot="end" fill="clear" onClick={() => void load(query, list)}>
                  Try again
                </IonButton>
              </IonItem>
            )}
            {loading && (
              <div className="ion-text-center ion-padding">
                <IonSpinner aria-label="Loading orders" />
              </div>
            )}
            {!loading && !error && list?.hasNextPage && (
              <div className="ion-text-center ion-padding">
                <IonButton fill="outline" onClick={() => void load(query, list)}>
                  Load more
                </IonButton>
              </div>
            )}
          </>
        )}
      </IonContent>
    </IonPage>
  );
}
