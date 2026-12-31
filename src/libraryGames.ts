import { parsePseudoCode, prepareIcon } from '@/utils';

/** Games of the library. The keys are the codes used in URLs and in the API. */
export const LIBRARY_GAMES: Record<string, { title: string; short: string }> = {
	eso: { title: 'The Elder Scrolls Online', short: 'ESO' },
	skyrim: { title: 'The Elder Scrolls V: Skyrim', short: 'Skyrim' },
	oblivion: { title: 'The Elder Scrolls IV: Oblivion', short: 'Oblivion' },
	shadowkey: { title: 'The Elder Scrolls Travels: Shadowkey', short: 'Shadowkey' },
	morrowind: { title: 'The Elder Scrolls III: Morrowind', short: 'Morrowind' },
	redguard: { title: 'The Elder Scrolls Adventures: Redguard', short: 'Redguard' },
	battlespire: { title: 'An Elder Scrolls Legend: Battlespire', short: 'Battlespire' },
	daggerfall: { title: 'The Elder Scrolls II: Daggerfall', short: 'Daggerfall' },
};

export const gameCard = (game: string) => `/public/img/library-tes/cards/${game}.webp`;

/** The glossary has one icon for all the TES Travels games. */
export const gameIcon = (game: string) => `/public/img/icons/${game === 'shadowkey' ? 'travels' : game}.png`;

/** The three small games share one FB2/EPUB file (Ebooks in ESO Suite's TesData.cs). */
export const libraryFile = (game: string, format: 'fb2' | 'epub') =>
	`/files/${['battlespire', 'redguard', 'shadowkey'].includes(game) ? 'battlespire-redguard-shadowkey' : game}-library.${format}`;

export const bookIcon = (game: string, icon: string) =>
	game === 'eso' ? prepareIcon(icon) : `/public/img/library-tes/${game}/icons/${icon}.webp`;

// ESO texts keep the game's pseudo code, the texts of the other games are ready HTML.

export const bookHtml = (game: string, text: string) =>
	game === 'eso' ? parsePseudoCode(text.replace(/\n/g, '<br>')) : text;

/** Text for meta descriptions: generateMetaDescription drops ESO's pseudo code itself, along with anything else in square brackets. */
export const bookPlainText = (game: string, text: string): string =>
	game === 'eso' ? text : text.replace(/<\/?span[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[[\]]/g, '');
