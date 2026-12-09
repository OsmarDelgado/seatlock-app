/** "Origin → Destination", read aloud as "Origin to Destination". */
export function Route({ origin, destination }: { origin: string; destination: string }) {
    return (
        <>
            {origin}
            <span aria-hidden="true"> → </span>
            <span className="visually-hidden"> to </span>
            {destination}
        </>
    );
}
