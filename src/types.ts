export type LibraryMobileTab = 'books' | 'categories' | 'releases';
export type AtomicShopMobileTab = 'items' | 'categories' | 'acquisition';
export type CampMobileTab = 'items' | 'categories';
export type ServerFilter = 'all' | 'live' | 'pts';

/** Which books of a game to list. Doubles as the tail of the API path. */
export type LibrarySection = 'books' | `categories/${number}` | `patches/${string}` | `addons/${number}`;

export interface LibraryGame {
	code: string;
	title: string;
	year: number;
	booksCount: number;
}

/** An entry of the library menu: a category or a release (an ESO patch, an add-on of another game). */
export interface LibraryMenuItem {
	section: LibrarySection;
	/** Page address inside the game's catalog. */
	path: string;
	title: string;
	count?: number;
}

export interface BookListItem {
	/** A number in ESO; FormID in Oblivion and Skyrim, record id in Morrowind. */
	id: number | string;
	titleEn: string;
	titleRu: string;
	icon: string;
	slug: string;
	/** ESO lists grouped by category only. */
	catId?: number;
	/** Add-on the book comes from; not in ESO. */
	part?: string | null;
}

/** The optional fields depend on the game: ESO has patches, the others have add-ons and item data. */
export interface Book extends BookListItem {
	textEn: string | null;
	textRu: string | null;
	category?: Category;
	editions?: BookEdition[];

	// ESO
	created?: Patch;
	updated?: Patch;
	group?: BookListItem[];
	/** Antiquities and antiquity sets only. */
	quality?: number | null;
	difficulty?: number | null;

	// The other games
	addon?: Pick<LibraryAddon, 'id' | 'slug'> | null;
	author?: string | null;
	/** Skill the book teaches. */
	skill?: string | null;
	effects?: string[];
	/** The first places only; placesCount is the total. */
	places?: string[];
	placesCount?: number;
	weight?: number | null;
	price?: number | null;
	series?: { titleRu: string; books: BookListItem[] } | null;
}

/** The same book in another game of the series. */
export interface BookEdition extends BookListItem {
	game: string;
	gameTitle: string;
	extent: 'same' | 'part' | 'fuller';
}

/** An add-on of a game; the base game is one of them, with id 1. */
export interface LibraryAddon {
	id: number;
	slug: string;
	title: string;
	booksCount: number;
}

export interface Patch {
	id: number;
	version: string;
	nameEn: string;
	nameRu: string;
	image: string;
	date: string;
	slug: string;
}

export interface Category {
	id: number;
	titleRu: string;
	slug: string;

	// ESO
	titleEn?: string;
	descEn?: string;
	descRu?: string;
	icon?: string;

	// The other games
	booksCount?: number;
}

export interface BooksResponse {
	books: BookListItem[];
	/** ESO patches only: the list is grouped by category. */
	categories?: Pick<Category, 'id' | 'titleRu'>[];
	pagination: {
		page: number;
		page_size: number;
		total_books: number;
		total_pages: number;
	}
}

export interface LastModified {
	lastModified: string;
}

export interface PatchBooksExport extends Patch {
	books: Book[];
	categories: Pick<Category, 'id' | 'titleRu'>[];
}

export type GlossaryServer = 'live' | 'pts';

export interface GlossaryGameCheckbox {
	id: string;
	name: string;
	icon: string;
	disabled?: boolean;
	label?: string;
	server?: GlossaryServer;
	legacyId?: string;
}

export interface GlossaryServerInfo {
	lastModified: string;
	version: string | null;
}

export type GlossaryUpdated = Record<GlossaryServer, GlossaryServerInfo | null>;

export interface Updated {
	library: LastModified;
	libraryTes: { lastModified: string | null };
	esoCrownCrates: LastModified;
	f76AtomicShop: LastModified;
	f76Camp: LastModified;
	f76Map: LastModified;
	glossary: Record<string, GlossaryUpdated>;
}

export interface GlossaryGameTag {
	[key: string]: string;
}

export interface GlossaryConfig {
	type: string;
	title: string;
	description: string;
	url: string;
	image: string;
	apiEndpoint: string;
	localStorageKey: string;
	defaultGames: string[];
	gameCheckboxes: GlossaryGameCheckbox[];
	gameTags?: GlossaryGameTag;
	dividerIndex: number;
}

export interface BreadcrumbItem {
	label: string;
	to?: string;
}

export interface ItemGallerySlide {
	href: string;
	src: string;
	srcset?: string;
	alt: string;
}

// F76 Atomic Shop

export interface AtomicShopCategory {
	formId: string;
	editorId: string;
	nameEn: string | null;
	nameRu: string | null;
	slug: string | null;
	orderId: number;
}

export interface AtomicShopSubcategory {
	formId: string;
	editorId: string;
	nameEn: string | null;
	nameRu: string | null;
	slug: string | null;
	parentCategoryFormId: string | null;
	parentCategoryEditorId: string | null;
	orderId: number;
}

export interface AtomicShopCategoryWithSubcategories extends AtomicShopCategory {
	subcategories: AtomicShopSubcategory[];
}

export interface AcquisitionSource {
	id: number;
	slug: string;
	type: string;
	number: number;
	nameEn: string | null;
	nameRu: string | null;
	startDate: number | null;
	endDate: number | null;
}

export interface AcquisitionSourcesByType {
	type: string;
	sources: AcquisitionSource[];
}

export interface AcquisitionTypeItemsResponse {
	type: string;
	items: AtomicShopItem[];
	pagination?: {
		page: number;
		pageSize: number;
		total_books: number;
		total_pages: number;
	}
}

export interface AcquisitionSourceItemsResponse {
	acquisitionSource: AcquisitionSource;
	items: AtomicShopItem[];
	categories: Pick<AtomicShopCategory, 'formId' | 'nameRu'>[];
	pagination?: {
		page: number;
		pageSize: number;
		total_books: number;
		total_pages: number;
	}
}

export interface CampUnlockedItem {
	formId: string;
	nameEn: string | null;
	nameRu: string | null;
	mainImage: string | null;
	slug: string | null;
	category: Pick<CampCategory, 'formId' | 'nameEn' | 'nameRu' | 'slug'> | null;
	subcategory: Pick<CampSubcategory, 'formId' | 'nameEn' | 'nameRu' | 'slug'> | null;
}

/** A position of the current Atomic Shop catalog. Dates are ISO (UTC). */
export interface AtomicShopOffer {
	regular: number;
	sale: number | null;
	saleUntil: string | null;
	fo1: boolean;
	lto: boolean;
	isNew: boolean;
	newUntil: string | null;
	/** Only sold inside a bundle: `regular` is the catalog's placeholder, the bundle's price is the real one. */
	bundleOnly: boolean;
}

/** A bundle the item is part of; `offer` is set while the bundle is in the catalog. */
export interface AtomicShopItemBundle {
	nameEn: string;
	nameRu: string | null;
	offer: AtomicShopOffer | null;
}

/** The regular price over the item's whole history. Dates are YYYY-MM-DD. */
export interface AtomicShopPrice {
	regular: number;
	reliable: boolean;
	sourceKind: 'official' | 'news' | 'competitor';
	firstSeen: string;
	lastSeen: string;
}

export interface AtomicShopItem {
	formId: string;
	editorId: string;
	nameEn: string | null;
	nameRu: string | null;
	descriptionEn: string | null;
	descriptionRu: string | null;
	mainImage: string | null;
	screenshots: string | string[] | null;
	video: string | null;
	// Set by the parser only once the video and its thumbnail are on the server.
	videoThumbnail?: string | null;
	videoUploadDate?: string | null;
	categoryFormId: string | null;
	subcategoryFormId: string | null;
	isPTS: boolean | null;
	supportItem: string | null;
	supportBundles: string | null;
	rarity: number | null;
	slug: string | null;
	orderByName: number;
	orderByFormId: number;
	campUnlockedItems: CampUnlockedItem[] | null;
	acquisitionSource?: Pick<AcquisitionSource, 'type' | 'number' | 'nameRu' | 'slug'> | null;
	offer?: AtomicShopOffer | null;
	price?: AtomicShopPrice | null;
	bundles?: AtomicShopItemBundle[];
}

export interface AtomicShopItemsResponse {
	category?: AtomicShopCategory;
	subcategory?: AtomicShopSubcategory;
	items: AtomicShopItem[];
	pagination?: {
		page: number;
		pageSize: number;
		total_books: number;
		total_pages: number;
	}
}

// F76 C.A.M.P.

export interface CampCategory {
	formId: string;
	editorId: string;
	nameEn: string | null;
	nameRu: string | null;
	slug: string | null;
	orderId: number;
}

export interface CampSubcategory {
	formId: string;
	editorId: string;
	nameEn: string | null;
	nameRu: string | null;
	slug: string | null;
	parentCategoryFormId: string | null;
	parentCategoryEditorId: string | null;
	orderId: number;
}

export interface CampCategoryWithSubcategories extends CampCategory {
	subcategories: CampSubcategory[];
}

export interface CampItem {
	formId: string;
	editorId: string;
	nameEn: string | null;
	nameRu: string | null;
	descriptionEn: string | null;
	descriptionRu: string | null;
	mainImage: string | null;
	screenshots: string | string[] | null;
	categoryFormId: string | null;
	subcategoryFormId: string | null;
	isPTS: boolean | null;
	slug: string | null;
	orderByName: number;
	orderByFormId: number;
}

export interface CampItemsResponse {
	category?: CampCategory;
	subcategory?: CampSubcategory;
	items: CampItem[];
	pagination?: {
		page: number;
		pageSize: number;
		total_books: number;
		total_pages: number;
	}
}

export interface LearnConditionFoodOrPlan {
	type: 'food' | 'plan';
	formId: string;
	editorId: string | null;
	en: string | null;
	ru: string | null;
}

export interface LearnConditionChallenge {
	type: 'challenge';
	formId: string;
	editorId: string | null;
	en: string | null;
	ru: string | null;
	category: string | null;
}

export interface LearnConditionEntitlement {
	type: 'entitlement';
	formId: string;
	editorId: string | null;
}

export interface LearnConditionWorkshop {
	type: 'workshop';
}

export interface LearnConditionLevel {
	type: 'level';
	level: number | null;
}

export interface LearnConditionQuest {
	type: 'quest';
	en: string | null;
	ru: string | null;
}

export interface LearnConditionMisc {
	type: 'misc';
	formId: string;
	en: string | null;
	ru: string | null;
}

export type LearnConditionLeaf =
	| LearnConditionFoodOrPlan
	| LearnConditionChallenge
	| LearnConditionEntitlement
	| LearnConditionWorkshop
	| LearnConditionLevel
	| LearnConditionQuest
	| LearnConditionMisc;

export type LearnConditionOrMember = LearnConditionLeaf | LearnConditionGroup;
export type LearnConditionOrGroup = LearnConditionOrMember[];
export type LearnConditionGroup = LearnConditionOrGroup[];

export interface UnlockedByEntitlement {
	formId: string;
	editorId: string;
	nameEn: string | null;
	nameRu: string | null;
	mainImage: string | null;
	screenshots: string[] | null;
	slug: string | null;
}

export interface CampShopInfo {
	descriptionEn: string | null;
	descriptionRu: string | null;
	screenshots: string[] | null;
	isSet: boolean;
}

export interface ProducesAvailabilityNote {
	en: string | null;
	ru: string | null;
}

export interface ProducesItemNode {
	kind: 'item';
	formId: string;
	editorId: string | null;
	en: string | null;
	ru: string | null;
	type: string | null;
	count: number;
	probability: number;
	availabilityNote: ProducesAvailabilityNote | null;
}

export interface ProducesListNode {
	kind: 'list';
	formId: string;
	editorId: string | null;
	en: string | null;
	ru: string | null;
	probability: number;
	availabilityNote: ProducesAvailabilityNote | null;
	entries: ProducesNode[];
}

export type ProducesNode = ProducesItemNode | ProducesListNode;

export interface ProducesMode {
	en: string | null;
	ru: string | null;
	intervalHours: number | null;
	outcomes: ProducesNode[];
	modeEn?: string;
	modeRu?: string;
	cost?: number;
}

export interface DisplayAllowedEntry {
	formId: string;
	en: string | null;
	ru: string | null;
	maxAmount: number;
}

export interface DisplayExcludedEntry {
	formId: string;
	en: string | null;
	ru: string | null;
}

export interface DisplayInfo {
	allowed: DisplayAllowedEntry[];
	excluded: DisplayExcludedEntry[];
}

export type BuffTrigger = 'whileUsing' | 'afterDelay' | 'onActivate' | 'onPassThrough' | 'onDrink' | 'fromAlly';
export type BuffCondition = 'noAllyNearby' | 'infatuatedAllyNearby' | 'romanticAllyNearby';
export type BuffPlayerType = 'human' | 'ghoul';

export interface LocalizedName {
	en: string | null;
	ru: string | null;
}

export interface BuffRequiredPerk {
	formId: string;
	name: LocalizedName;
}

export interface BuffEffect {
	mgefFormId: string;
	description: LocalizedName;
	magnitude: number;
	duration: number;
	actorValueFormId: string | null;
	requiresPerk: BuffRequiredPerk | null;
	playerType: BuffPlayerType | null;
}

export interface Buff {
	spellFormId: string;
	name: LocalizedName;
	trigger: BuffTrigger;
	delaySeconds: number | null;
	cooldownSeconds: number | null;
	condition: BuffCondition | null;
	diseaseRisk: boolean;
	effects: BuffEffect[];
}

export interface ArcadeGame {
	name: LocalizedName;
	description: LocalizedName;
	pointsDescription: LocalizedName;
}

export interface WaterSource {
	collectItem: Omit<CampGivenItem, 'count'>;
	collectRadiationDamage: number | null;
}

export interface AllyVendorVisitor {
	npcFormId: string;
	name: LocalizedName;
	spawnChance: number;
	afterQuests: number | null;
	beforeAnyQuest: boolean;
	questsOf: { npcFormId: string; name: LocalizedName } | null;
	byStory: boolean;
}

export interface AllyStockItem {
	kind: 'item';
	formId: string;
	editorId: string | null;
	en: string | null;
	ru: string | null;
	type: string | null;
	value: number | null;
	probability: number;
	eventOnly: boolean;
	byRegion: boolean;
}

export interface AllyStockCategory {
	kind: 'category';
	en: string | null;
	ru: string | null;
	count: number;
}

export type AllyStockRow = AllyStockItem | AllyStockCategory;

export interface Ally {
	npcFormId: string;
	editorId: string;
	name: LocalizedName;
	female: boolean;
	isVendor: boolean;
	stock: AllyStockRow[] | null;
	hasRomance: boolean;
	vendorVisitors: AllyVendorVisitor[];
	buffs: AllyBuffs | null;
}

export type AllyBuffMode = 'single' | 'random' | 'timeOfDay' | 'payment' | 'services';

export interface AllyBuffPayment {
	formId: string;
	en: string | null;
	ru: string | null;
}

export interface AllyBuffOption {
	buff: Buff;
	timeOfDay: 'day' | 'night' | null;
	payment: AllyBuffPayment[] | null;
}

export interface AllyBuffs {
	mode: AllyBuffMode;
	options: AllyBuffOption[];
}

export interface RecipeComponent {
	formId: string;
	editorId: string | null;
	nameEn: string | null;
	nameRu: string | null;
	count: number;
}

export interface RecipeInfo {
	formId: string;
	editorId: string;
	nameEn: string | null;
	nameRu: string | null;
	descriptionEn: string | null;
	descriptionRu: string | null;
	components: RecipeComponent[];
}

export interface RecipeSiblingItem {
	formId: string;
	nameEn: string | null;
	nameRu: string | null;
	slug: string | null;
}

export interface CampStorageInfo {
	group: string;
	lists: { formId: string; en: string | null; ru: string | null }[];
	limit: number | null;
	items?: { formId: string; editorId: string | null; en: string | null; ru: string | null; type: string | null }[];
	// percent of a core per minute
	chargeRate?: number;
}

export interface CampGivenItem {
	formId: string;
	editorId: string | null;
	en: string | null;
	ru: string | null;
	type: string | null;
	count: number;
}

export interface CampSharedLimitCategory extends Pick<CampCategory, 'formId' | 'nameEn' | 'nameRu' | 'slug'> {
	count: number;
}

export interface CampSharedLimit {
	total: number;
	items: RecipeSiblingItem[];
	categories: CampSharedLimitCategory[];
}

export interface CampItemWithRelations extends CampItem {
	category: Pick<CampCategory, 'formId' | 'nameEn' | 'nameRu' | 'slug'> | null;
	subcategory: Pick<CampSubcategory, 'formId' | 'nameEn' | 'nameRu' | 'slug'> | null;
	/** a 3D model is in the viewer pack (/public/3d/f76/camp/) */
	has3d: boolean;
	camp: boolean;
	shelter: boolean;
	workshop: boolean;
	campOwned: boolean;
	campMaxFormId: string | null;
	campMaxValue: number | null;
	workshopMaxFormId: string | null;
	workshopMaxValue: number | null;
	carryWeight: number | null;
	requiresPower: boolean;
	powerRequired: number;
	powerConnectable: boolean;
	powerGenerated: number;
	powerRadiated: number;
	learnConditions: LearnConditionGroup | null;
	produces: ProducesMode[] | null;
	display: DisplayInfo | null;
	buffs: Buff[] | null;
	arcadeGame: ArcadeGame | null;
	waterSource: WaterSource | null;
	ally: Ally | null;
	unlockedByEntitlements: UnlockedByEntitlement[] | null;
	shopInfo: CampShopInfo | null;
	sharedLimit: CampSharedLimit | null;
	storage: CampStorageInfo | null;
	givesItems: CampGivenItem[] | null;
	spoilRate: number | null;
	surface: 'dirt' | 'water' | null;
	weather: CampWeatherInfo | null;
	// In flamingo units (one Lawn Flamingo); null for wallpapers.
	budget: number | null;
	// The whole C.A.M.P. budget in the same units.
	campBudgetLimit: number | null;
	recipe: RecipeInfo | null;
	recipeItems: RecipeSiblingItem[];
}

export interface CampWeatherInfo {
	type: 'radiation' | 'rain' | 'sandstorm' | 'other';
	intenseEffects: boolean;
}

export type CampSubItemEffectKind ='hunger' | 'thirst' | 'rads' | 'disease' | 'feral';
export type CampSubItemEffectCondition = 'ghoul' | 'notGhoul' | 'night' | 'ally' | 'team' | 'drunk';

export interface CampSubItemEffect {
	kind: CampSubItemEffectKind | null;
	mgefFormId: string;
	description: LocalizedName | null;
	magnitude: number;
	duration: number;
	requiresPerk: { formId: string; name: LocalizedName | null; rank: number | null } | null;
	condition: CampSubItemEffectCondition | null;
}

export interface CampSubItemDetails {
	components?: { formId: string; name: LocalizedName | null; count: number }[];
	consumable?: {
		effects: CampSubItemEffect[];
		spoilMinutes: number | null;
		ferments: boolean;
		spoilsInto: { formId: string; name: LocalizedName | null } | null;
		addiction: { name: LocalizedName | null; chance: number } | null;
	};
	ammo?: { formId: string; name: LocalizedName | null };
}

export interface CampSubItem {
	formId: string;
	editorId: string | null;
	formType: string;
	type: string | null;
	nameEn: string | null;
	nameRu: string | null;
	descriptionEn: string | null;
	descriptionRu: string | null;
	weight: number | null;
	value: number | null;
	details: CampSubItemDetails | null;
	usedIn: RecipeSiblingItem[];
	teaches: RecipeSiblingItem[];
}

// ESO crown crates

export type CrownCrateSection = 'seasonal' | 'special';
export type CrownCrateSaleSeason = 'spring' | 'summer' | 'autumn' | 'winter';

export interface CrownCrateListItem {
	id: number;
	slug: string;
	nameEn: string;
	nameRu: string;
	section: CrownCrateSection;
	// Winter of saleYear runs from December of saleYear to February of saleYear + 1.
	saleSeason: CrownCrateSaleSeason | null;
	saleYear: number | null;
	isPTS: boolean;
	addedVersion: string;
	cardBack: string;
	// Card back shown on hover.
	cardBackGlow: string;
	image: string | null;
	rewardsCount: number;
}

// Tiers: 1 COMMON … 7 RADIANT APEX.
export interface CrownCrateCard {
	card: number;
	tiers: number[];
}

export interface CrownCrateReward {
	productId: number;
	tier: number;
	position: number;
	collectibleId: number | null;
	itemId: number | null;
	nameEn: string;
	nameRu: string;
	typeEn: string;
	typeRu: string;
	descriptionEn: string | null;
	descriptionRu: string | null;
	flavorEn: string | null;
	flavorRu: string | null;
	cooldownMs: number | null;
	count: number;
	// Gem price (0 — can't be bought for gems) and gems received for a duplicate.
	price: number;
	extraction: number;
	card: string;
	cardSmall: string;
	image: string | null;
	icon: string | null;
}

export interface CrownCrate extends CrownCrateListItem {
	descriptionEn: string | null;
	descriptionRu: string | null;
	noteEn: string | null;
	noteRu: string | null;
	cards: CrownCrateCard[];
	rewards: CrownCrateReward[];
}

// Fallout 76 map

export interface F76MapRegion {
	formId: string;
	nameEn: string;
	nameRu: string;
}

export interface F76MapMarker {
	formId: string;
	// 'location' is a map marker, 'region' is a region name label.
	kind: 'location' | 'region';
	// Symbol class in the game's mapmarkerslibrary.swf; the icon is <icon>.svg.
	icon: string;
	nameEn: string;
	nameRu: string;
	regionFormId: string | null;
	// Pixels of the 4096×4096 map texture, origin top left.
	mapX: number;
	mapY: number;
	// Game world coordinates.
	x: number;
	y: number;
	isPts: boolean;
	initiallyDisabled: boolean;
	// Region label colors from the game's settings (#rrggbb): text and the band behind it; null for location markers.
	textColor: string | null;
	backgroundColor: string | null;
}

// A layer of points (collectible spawns, vendors) or of areas (C.A.M.P. zones); its contents load when it is turned on.
export interface F76MapLayer {
	id: string;
	kind: 'points' | 'zones';
	nameEn: string;
	nameRu: string;
	count: number;
	// Every point of the layer is new on PTS
	isPts: boolean;
}

export interface F76MapObject {
	formId: string;
	// Own name of the point (a vendor); null means the layer's name.
	nameEn: string | null;
	nameRu: string | null;
	regionFormId: string | null;
	// Named location of the point, or the interior it is in; null in the wilderness.
	placeNameEn: string | null;
	placeNameRu: string | null;
	// Inside an interior: the point is the interior's entrance and count is the number of copies inside.
	inside: boolean;
	count: number;
	mapX: number;
	mapY: number;
	isPts: boolean;
}

// An area: the outer ring and its holes, each in map pixels: x0, y0, x1, y1, …
// Areas of one zone layer never overlap; those of a fish or of a location area (not layers) may.
export interface F76MapZoneData {
	// C.A.M.P. zones: 'allowed' — a C.A.M.P. can stand here, 'blocked' — a no-build zone, 'near' — around one, where
	// the C.A.M.P.'s own radius would reach into it. Regions and fishing: the region's form ID; a fish: its water
	// piece ('w<n>'); a location area: the marker's form ID
	kind: string;
	rings: number[][];
}

export type F76MapLayerContents =
	| { kind: 'points'; objects: F76MapObject[] }
	| { kind: 'zones'; zones: F76MapZoneData[] };

export interface F76MapComponent {
	formId: string;
	nameEn: string;
	nameRu: string;
}

export interface F76MapItem {
	id: string;
	category: string;
	nameEn: string;
	nameRu: string;
	// Placed copies, counting every copy inside interiors
	count: number;
	isPts: boolean;
	// Indexes into F76MapItemCatalog.components
	components: number[];
}

export interface F76MapFish {
	formId: string;
	nameEn: string;
	nameRu: string;
	isPts: boolean;
	// Months (1–12) it bites in; empty: every month
	months: number[];
}

// Water pieces (zone kinds) where the fish bites in this month
export interface F76MapFishMonth {
	month: number;
	areas: string[];
}

// Item group from in-game challenges ("Довоенная пища")
export interface F76MapItemGroup {
	id: string;
	nameEn: string;
	nameRu: string;
	// Names of the challenges that use the group, searched together with the group name
	challengesEn: string[];
	challengesRu: string[];
	// Point layers whose items also belong to the group (bobbleheads, magazines)
	layers: string[];
	count: number;
	// Group of creature species (from kill challenges): count is spawn points, not items
	creatures: boolean;
}

export interface F76MapItemCatalog {
	components: F76MapComponent[];
	items: F76MapItem[];
	fish: F76MapFish[];
	groups: F76MapItemGroup[];
}

// Interior where the fish bites; the point is its entrance
export interface F76MapFishPlace {
	placeFormId: string | null;
	placeNameRu: string | null;
	mapX: number;
	mapY: number;
}

// Water where the fish can bite; weather, bait and season are not counted.
// places: only for fish that bite nowhere outdoors
export interface F76MapFishZones {
	fish: F76MapFish;
	zones: F76MapZoneData[];
	places: F76MapFishPlace[];
	// Only for fish that bite not every month: the Gold Axolotl's water moves with the month
	months: F76MapFishMonth[];
}

// The location's outer cells: where the game counts you as being in it. Empty for markers without a location.
export interface F76MapMarkerArea {
	zones: F76MapZoneData[];
}

// Point: [mapX, mapY, itemIndex, placeIndex (-1 — wilderness), count, inside (0/1), isPts (0/1)]
export interface F76MapItemPoints {
	items: F76MapFoundItem[];
	places: { formId: string; nameEn: string; nameRu: string }[];
	// [mapX, mapY, item, place, count, inside, isPts, chance (creatures; items that appear only by chance)]
	points: [number, number, number, number, number, number, number, number?][];
}

export interface F76MapData {
	regions: F76MapRegion[];
	markers: F76MapMarker[];
	layers: F76MapLayer[];
	// Resources to look for without the item catalog: junk components and ore veins
	components: F76MapComponent[];
	ores: F76MapItemSummary[];
	// Fish that bite in a single month (axolotls)
	monthFish: { month: number; formId: string }[];
}

export interface F76MapItemSummary {
	id: string;
	nameEn: string;
	nameRu: string;
	count: number;
}

export interface F76MapFoundItem extends F76MapItemSummary {
	category: string;
	// Several when same-named records are merged into one item; a point doesn't tell which of them it is
	formIds: string[];
}
