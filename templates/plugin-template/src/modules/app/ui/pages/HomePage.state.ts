export interface HomePageState {
    appName: string;
    /** Key of the text in src/ui/i18n/locales, so that the page follows the language of the user. */
    guidanceKey: string;
}

export function createHomePageState(appName: string): HomePageState {
    return {
        appName,
        guidanceKey: 'home.guidance',
    };
}
