import type {
  DiscountShowcaseConfig,
  FooterFeatureConfig,
} from './config/storefrontConfig.ts';
import type { WebsiteEditorConfig } from './config/websiteEditorSchema.ts';

export type SizeOption = 'S' | 'M' | 'L' | 'XL' | 'XXL';

export type SocialPlatformId =
  | 'instagram'
  | 'tiktok'
  | 'facebook'
  | 'youtube'
  | 'x'
  | 'pinterest'
  | 'snapchat'
  | 'whatsapp'
  | 'telegram'
  | 'discord'
  | 'twitch'
  | 'spotify'
  | 'threads';

export interface OwnerSocialLinkEntry {
  platform: SocialPlatformId;
  label: string;
  url: string;
  enabled: boolean;
}

export type SoundPresetId =
  | 'obsidian_chime'
  | 'crescent_bell'
  | 'double_ping'
  | 'soft_drop';

export interface ProductPreOrderConfig {
  enabled: boolean;
  maxPreOrders: number;
  reservedCount: number;
  startDate?: string;
  endDate?: string;
  expectedShippingDate?: string;
  ownerLocked?: boolean;
}

export interface OwnerPreOrderSettings {
  preOrdersEnabledGlobally: boolean;
  ownerLockProductPreOrderEdits: boolean;
  upfrontPaymentNotice: string;
  bankTransferNotice: string;
}

export interface ClubProduct {
  id: string;
  title: string;
  category: string;
  description: string;
  imageUrl: string;
  backImageUrl?: string;
  gallery: string[];
  price: number;
  onSale: boolean;
  oldPrice: number;
  salePrice: number;
  sizes: SizeOption[];
  stock: number; // 0 = Sold out
  featured: boolean;
  active?: boolean;
  imageScale?: number;
  isMystery?: boolean;
  mysteryConfig?: {
    questionMarkColor?: string;
    questionMarkSize?: string;
    mysteryBgColor?: string;
    imageScale?: number;
  };
  preOrder?: ProductPreOrderConfig;
  createdAt: string;
}

export interface EarlyAccessPassword {
  id: string;
  code: string;
  label: string;
  active: boolean;
  expiresAt?: string;
  createdAt: string;
  usageCount: number;
}

export interface StoreSettings {
  brandName: string;
  brandLogoUrl: string;
  brandTagline: string;
  announcementText: string;
  announcementEnabled?: boolean;
  announcementSpeedSeconds?: number;
  discountShowcase?: DiscountShowcaseConfig;
  footerConfig?: FooterFeatureConfig;
  storeOpen: boolean;
  closedMessage: string;
  ownerEmail: string;
  supportEmail: string;
  ownerSocialLinks?: OwnerSocialLinkEntry[];
  ownerNotificationPrefs?: OwnerNotificationPreferences;
  ownerPreOrderSettings?: OwnerPreOrderSettings;
  currency: string;
  shippingFee: number;
  shippingRatesByCountry?: Record<string, number>;
  freeShippingEnabled: boolean;
  freeShippingThreshold: number;
  lockStorefront: boolean;
  earlyAccessCode: string; // legacy synced active primary passcode
  showEarlyAccessForm: boolean;
  showBoutiqueIntro: boolean;
  show3DHomeLogo: boolean;
  animate3DHomeLogo: boolean;
  homeLogoRotationSpeed: 'slow' | 'normal' | 'editorial';
  showCamoBackground: boolean;
  camoIntensity: number; // 0.3 to 1.0
  showCountdown: boolean;
  countdownTargetIso: string;
  countdownTimezone: string;
  siteEditor?: WebsiteEditorConfig;
}

export interface WebsiteEditorDraft {
  settings: Partial<StoreSettings>;
  updatedAt: string;
  updatedBy: string;
}

export interface WebsiteEditorVersion {
  id: string;
  versionNumber: number;
  publishedAt: string;
  publishedBy: string;
  note: string;
  summary: string[];
  snapshot: StoreSettings;
}

export interface AssetUsageRef {
  kind: 'product' | 'published_setting' | 'draft_setting';
  label: string;
  targetId?: string;
}

export interface AssetLibraryItem {
  key: string;
  filename: string;
  url: string;
  size: number;
  contentType: string;
  uploadedAt: string;
  provider: 'r2' | 'local';
  inUse: boolean;
  usageRefs: AssetUsageRef[];
}

export interface IntegrationsConfig {
  whatsappNumber: string;
  nardoPayUrl: string;
  resendFromEmail: string;
  resendSubject: string;
  resendTemplate: string;
}

export interface EarlyAccessSubscriber {
  id: string;
  contact: string; // email or E.164 phone
  type: 'email' | 'phone';
  countryCode?: string;
  countryName?: string;
  dialCode?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  codeSent: boolean;
  sentCode?: string;
  lastSentAt?: string;
  emailStatus?: 'not_sent' | 'sent' | 'failed';
  resendMessage?: string;
}

export interface ClubOrderItem {
  productId: string;
  title: string;
  imageUrl: string;
  size: SizeOption;
  quantity: number;
  unitPrice: number;
  isPreOrder?: boolean;
  expectedShippingDate?: string;
}

export type OrderPaymentStatus =
  | 'pending_verification'
  | 'awaiting_bank_transfer'
  | 'payment_submitted'
  | 'verified_paid'
  | 'payment_rejected'
  | 'whatsapp_order'
  | 'expired'
  | 'refunded'
  | 'failed';

export type OrderFulfillmentStatus =
  | 'pending'
  | 'preorder_confirmed'
  | 'preparing'
  | 'ready_to_ship'
  | 'confirmed'
  | 'shipped'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export interface ClubOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  phone: string;
  country: string;
  countryCode: string;
  dialCode: string;
  city: string;
  stateRegion: string;
  postalCode: string;
  address: string;
  items: ClubOrderItem[];
  subtotal: number;
  shippingFee: number;
  discountAmount: number;
  total: number;
  currency: string;
  paymentMethod: 'nardo_pay' | 'whatsapp';
  paymentStatus: OrderPaymentStatus;
  paymentVerifiedAt?: string;
  paymentReference?: string;
  transferReference?: string;
  paymentRejectionReason?: string;
  paymentRejectedAt?: string;
  customerReceiptStatus: 'not_sent' | 'sent' | 'failed';
  customerReceiptError?: string;
  ownerReceiptStatus: 'not_sent' | 'sent' | 'failed';
  ownerReceiptError?: string;
  status: 'pending' | 'paid' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled' | 'completed';
  fulfillmentStatus?: OrderFulfillmentStatus;
  isPreOrder?: boolean;
  expectedShippingDate?: string;
  preorderCapacityState?: 'none' | 'reserved' | 'released';
  inventoryDeducted?: boolean;
  inventoryRestored?: boolean;
  cancelledAt?: string;
  cancelledBy?: string;
  cancellationReason?: string;
  updatedAt?: string;
  createdAt: string;
}

export interface OrderHistoryEntry {
  id: string;
  orderId: string;
  orderNumber: string;
  eventType: string;
  actorRole: string;
  actorEmail?: string;
  details: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface CartItem {
  productId: string;
  size: SizeOption;
  quantity: number;
}

export type DeliveryScheduleStatus =
  | 'scheduled'
  | 'sending'
  | 'completed'
  | 'partially_failed'
  | 'cancelled';

export interface ScheduledRecipientResult {
  subscriberId: string;
  email: string;
  status: 'pending' | 'sent' | 'failed';
  sentAt?: string;
  messageId?: string;
  error?: string;
}

export interface EarlyAccessDeliverySchedule {
  id: string;
  launchName: string;
  passcode: string;
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string; // HH:mm
  timezone: string;
  scheduledAtIso: string; // UTC ISO timestamp
  enabled: boolean;
  targetMode: 'all_approved' | 'selected';
  selectedSubscriberIds: string[];
  emailSubject: string;
  emailMessage: string;
  fromEmail: string;
  brandName: string;
  brandTagline: string;
  status: DeliveryScheduleStatus;
  selectedCount: number;
  sentCount: number;
  failedCount: number;
  recipients: ScheduledRecipientResult[];
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string;
  lastError?: string;
}

export interface SchedulerStateResponse {
  globalEnabled: boolean;
  resendConfigured: boolean;
  workerIntervalSeconds: number;
  schedules: EarlyAccessDeliverySchedule[];
}

export type OwnerNotificationType =
  | 'order_new'
  | 'preorder_new'
  | 'preorder_shipped'
  | 'order_confirmed'
  | 'order_cancelled'
  | 'payment_submitted'
  | 'payment_verified'
  | 'payment_rejected'
  | 'payment_failed'
  | 'order_email_sent'
  | 'early_access_request'
  | 'early_access_approved'
  | 'early_access_email_sent'
  | 'early_access_email_failed'
  | 'schedule_completed'
  | 'email_failed'
  | 'low_stock'
  | 'store_status'
  | 'system_error';

export type NotificationCategory =
  | 'all'
  | 'orders'
  | 'early_access'
  | 'payments'
  | 'email_errors'
  | 'cancellations';

export type OwnerSectionTarget =
  | 'overview'
  | 'notifications'
  | 'orders'
  | 'preorders'
  | 'early_access'
  | 'products'
  | 'settings';

export interface OwnerNotification {
  id: string;
  type: OwnerNotificationType;
  category?: NotificationCategory | string;
  title: string;
  description: string;
  createdAt: string;
  read: boolean;
  isTest: boolean;
  targetRole?: 'both' | 'owner' | 'admin';
  orderId?: string;
  orderNumber?: string;
  subscriberId?: string;
  customerLabel?: string;
  targetSection: OwnerSectionTarget;
  metadata?: Record<string, unknown>;
  testOrderSnapshot?: ClubOrder;
}

export interface PushSubscriptionInfo {
  id: string;
  role: 'owner' | 'admin';
  userEmail: string;
  endpoint: string;
  userAgent?: string;
  enabled: boolean;
  lastError?: string;
  lastSentAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OwnerNotificationPreferences {
  soundEnabled?: boolean;
  newOrderSoundEnabled: boolean;
  preOrderSoundEnabled?: boolean;
  paymentSoundEnabled?: boolean;
  customerActivitySoundEnabled?: boolean;
  importantAlertsSoundEnabled?: boolean;
  otherSoundsEnabled: boolean;
  volume: number; // 0 to 1
  selectedSoundId?: SoundPresetId;
  browserNotificationsEnabled: boolean;
  alerts: {
    newOrder: boolean;
    preOrder?: boolean;
    payment: boolean;
    earlyAccess: boolean;
    lowStock: boolean;
    emailFailure: boolean;
  };
}

export interface TestOrderRecord extends ClubOrder {
  isTest: true;
}

export type SystemTestOutcome = 'PASS' | 'FAIL' | 'NEEDS_CONFIGURATION' | 'NOT_TESTED';

export interface SystemTestItemResult {
  id: string;
  module: 'early_access' | 'orders_payments' | 'email' | 'website' | 'owner_app';
  name: string;
  status: SystemTestOutcome;
  details: string;
  fixSectionLabel?: string;
  fixTab?: 'settings' | 'early_access' | 'products' | 'orders' | 'integrations' | 'health';
  fixRoute?: string;
  lastRunAt?: string;
}

export interface ClubState {
  settings: StoreSettings;
  integrations: IntegrationsConfig;
  accessPasswords: EarlyAccessPassword[];
  products: ClubProduct[];
  subscribers: EarlyAccessSubscriber[];
  orders: ClubOrder[];
  cart: CartItem[];
}


