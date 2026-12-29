// How a page with a pad is asked for its phone view (`phone-view-tab.tsx`). The server reads it too, so this is no client module.

/** Added to a link on that page. */
export const PHONE_VIEW = "view=phone";
export const asksPhoneView = ({ view }: { view?: string | string[] }): boolean => view === "phone";
