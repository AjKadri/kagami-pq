/** The progress line ("Sent. Waiting for the monitor…") belongs to the wait; once a result shows, it goes. */
export const progressLine = (note: string, resultShown: boolean) => (resultShown ? "" : note);
