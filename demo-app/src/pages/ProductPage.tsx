/** Product detail: gallery, price, variant picker, description and an Add to cart bar. */
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonPage,
  IonSkeletonText,
  IonSpinner,
  IonToolbar,
  useIonRouter,
  useIonToast,
} from '@ionic/react';
import { StorefrontError, fromVariantGid } from 'capacitor-shopify-assistant';
import type { Assistant } from 'capacitor-shopify-assistant';
import { alertCircleOutline, checkmarkCircle, closeCircleOutline, imageOutline, searchOutline } from 'ionicons/icons';
import { useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';

import { assistant } from '../assistant/setup';
import { isFromChat } from '../assistant/productLinks';
import { CartButton } from '../components/CartButton';
import { Price } from '../components/Price';
import { StateMessage } from '../components/StateMessage';
import { toastPlacement } from '../lib/anchor';
import { describeError } from '../lib/errors';
import type { FriendlyError } from '../lib/errors';
import { formatMoney } from '../lib/money';
import { useStore } from '../lib/store';
import type { ProductDetail, ShopImage } from '../lib/storefront';
import { useAsync } from '../lib/useAsync';
import { findVariant, initialSelection, isValueAvailable, visibleOptions } from '../lib/variants';
import type { Selection } from '../lib/variants';
import { cachedProduct, cart, loadProduct } from '../services';

/** Swipeable images with page dots. Shows `focus` first when it is one of them (the variant image). */
function Gallery({ images, focus, title }: { images: ShopImage[]; focus: ShopImage | null; title: string }) {
  const [index, setIndex] = useState(0);
  const ordered = useMemo(() => {
    if (!focus) return images;
    return [focus, ...images.filter((image) => image.url !== focus.url)];
  }, [images, focus]);

  if (ordered.length === 0) {
    return (
      <div className="rl-gallery">
        <div className="rl-gallery-item rl-placeholder">
          <IonIcon icon={imageOutline} aria-hidden="true" />
        </div>
      </div>
    );
  }
  return (
    <>
      <div
        className="rl-gallery"
        key={ordered[0].url}
        onScroll={(event) => {
          const element = event.currentTarget;
          setIndex(Math.round(element.scrollLeft / element.clientWidth));
        }}
      >
        {ordered.map((image, position) => (
          <div className="rl-gallery-item" key={image.url}>
            <img src={image.url} alt={image.altText ?? (position === 0 ? title : '')} />
          </div>
        ))}
      </div>
      {ordered.length > 1 && (
        <div className="rl-dots" aria-hidden="true">
          {ordered.map((image, position) => (
            <span key={image.url} className={position === index ? 'active' : ''} />
          ))}
        </div>
      )}
    </>
  );
}

/** Skeleton in the shape of the loaded page. */
function ProductSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading product">
      <IonSkeletonText animated className="rl-skeleton-square" />
      <div className="rl-detail">
        <IonSkeletonText animated style={{ width: '70%', height: 24 }} />
        <IonSkeletonText animated style={{ width: '30%', height: 20, marginTop: 12 }} />
        <IonSkeletonText animated style={{ width: '100%', marginTop: 32 }} />
        <IonSkeletonText animated style={{ width: '90%' }} />
        <IonSkeletonText animated style={{ width: '60%' }} />
      </div>
    </div>
  );
}

/**
 * What to say when adding to the assistant's cart failed. After a lost reply the item may be in the
 * cart after all (see `CartController.add`), so that message does not say it is not.
 */
function describeChatCartError(error: unknown): FriendlyError {
  const code = error instanceof StorefrontError ? error.code : '';
  if (code === 'out_of_stock') return { title: 'Sold out', message: "There isn't enough stock, so it wasn't added." };
  if (code === 'timeout' || code === 'network' || code === 'bad_response') {
    return { title: "Couldn't confirm the add", message: "Check the chat's cart before trying again." };
  }
  return { title: "Couldn't add to cart", message: 'Please try again.' };
}

/** The loaded product with its picker and buy bar state. */
function ProductBody({
  product,
  variantNumber,
  chatCart,
}: {
  product: ProductDetail;
  variantNumber: string | null;
  /** The assistant's cart when the chat opened this screen; `null` adds to Ridgeline's cart. */
  chatCart: Assistant['cart'] | null;
}) {
  // `variantNumber` only picks where the picker starts; a later change of it is ignored.
  const [selection, setSelection] = useState<Selection>(() => initialSelection(product.variants, variantNumber));
  const variant = findVariant(product.variants, selection);
  const { addingVariantId } = useStore(cart);
  const [addingToChat, setAddingToChat] = useState(false);
  const adding = chatCart ? addingToChat : addingVariantId !== null && addingVariantId === variant?.id;
  const [presentToast] = useIonToast();
  const router = useIonRouter();
  const options = visibleOptions(product.options);

  /**
   * Adds the selected variant and confirms with a toast that leads to the cart it went into: the cart
   * screen, or back to the chat. A failure shows why instead.
   */
  async function addToCart() {
    if (!variant) return;
    try {
      if (chatCart) {
        setAddingToChat(true);
        await chatCart.add(fromVariantGid(variant.id), 1);
      } else await cart.add(variant.id, 1);
      void presentToast({
        message: chatCart ? `Added to the chat's cart: ${product.title}` : `Added to cart: ${product.title}`,
        icon: checkmarkCircle,
        duration: 2500,
        color: 'dark',
        ...toastPlacement(),
        buttons: [
          chatCart
            ? { text: 'Back to chat', handler: () => router.goBack() }
            : { text: 'View cart', handler: () => router.push('/cart') },
        ],
      });
    } catch (error) {
      const friendly = chatCart ? describeChatCartError(error) : describeError(error);
      void presentToast({
        header: friendly.title,
        message: friendly.message,
        icon: alertCircleOutline,
        duration: 4000,
        color: 'danger',
        ...toastPlacement(),
      });
    } finally {
      setAddingToChat(false);
    }
  }

  const available = variant?.availableForSale ?? false;
  return (
    <>
      <IonContent>
        <Gallery images={product.images} focus={variant?.image ?? null} title={product.title} />
        <div className="rl-detail">
          <h1>{product.title}</h1>
          {variant ? (
            <Price price={variant.price} compareAt={variant.compareAtPrice} />
          ) : (
            <Price price={product.price} />
          )}
          <div className={`rl-stock${available ? '' : ' out'}`}>
            <IonIcon icon={available ? checkmarkCircle : closeCircleOutline} aria-hidden="true" />
            {available ? 'In stock, ready to ship' : variant ? 'Sold out' : 'Not available in this combination'}
          </div>

          {options.map((option) => (
            <div className="rl-option" key={option.name} role="radiogroup" aria-label={option.name}>
              <div className="rl-option-label">
                {option.name}
                <strong>{selection[option.name]}</strong>
              </div>
              <div className="rl-option-values">
                {option.values.map((value) => {
                  const selected = selection[option.name] === value;
                  const valueAvailable = isValueAvailable(product.variants, selection, option.name, value);
                  return (
                    <button
                      type="button"
                      key={value}
                      role="radio"
                      aria-checked={selected}
                      aria-label={`${option.name}: ${value}${valueAvailable ? '' : ', sold out'}`}
                      className={`rl-option-value${selected ? ' selected' : ''}${valueAvailable ? '' : ' unavailable'}`}
                      onClick={() => setSelection((previous) => ({ ...previous, [option.name]: value }))}
                    >
                      {value}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {product.description && <div className="rl-description">{product.description}</div>}
        </div>
      </IonContent>
      <IonFooter>
        <IonToolbar className="rl-buy-bar">
          <IonButton expand="block" disabled={!available || adding} onClick={() => void addToCart()}>
            {adding ? (
              <IonSpinner name="crescent" aria-label="Adding to cart" />
            ) : available && variant ? (
              `Add to cart · ${formatMoney(variant.price)}`
            ) : variant ? (
              'Sold out'
            ) : (
              'Unavailable'
            )}
          </IonButton>
        </IonToolbar>
      </IonFooter>
    </>
  );
}

/**
 * The product screen for the route `/product/:handle`. A product link from the assistant's chat adds
 * `?variant=<number>`, which starts that variant selected, and `from=assistant`, which makes "Add to
 * cart" fill the assistant's cart and drops the toolbar's button for Ridgeline's cart. The toolbar has
 * no title: the page heading names the product.
 */
export function ProductPage() {
  const { handle = '' } = useParams<{ handle: string }>();
  const { search } = useLocation();
  const variantNumber = new URLSearchParams(search).get('variant');
  const chatCart = (isFromChat(search) && assistant?.cart) || null;
  // Rendered from the grid's data at once; the fetch only refreshes stock and prices behind it.
  const product = useAsync(() => loadProduct(handle), handle, cachedProduct(handle));
  let body;
  if (product.error && !product.data) {
    const friendly = describeError(product.error);
    body = (
      <IonContent>
        <StateMessage
          icon={alertCircleOutline}
          tone="error"
          title={friendly.title}
          message={friendly.message}
          actionLabel="Try again"
          onAction={() => void product.reload()}
        />
      </IonContent>
    );
  } else if (product.loading && !product.data) {
    body = (
      <IonContent>
        <ProductSkeleton />
      </IonContent>
    );
  } else if (!product.data) {
    body = (
      <IonContent>
        <StateMessage
          icon={searchOutline}
          title="Product not found"
          message="It may have been removed from the store."
          actionLabel="Back to shop"
          routerLink="/home"
        />
      </IonContent>
    );
  } else {
    // Keyed by id, not by object: a background refresh keeps the buyer's variant selection.
    body = (
      <ProductBody product={product.data} variantNumber={variantNumber} chatCart={chatCart} key={product.data.id} />
    );
  }

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/home" text="" aria-label="Back" />
          </IonButtons>
          {!chatCart && (
            <IonButtons slot="end">
              <CartButton />
            </IonButtons>
          )}
        </IonToolbar>
      </IonHeader>
      {body}
    </IonPage>
  );
}
