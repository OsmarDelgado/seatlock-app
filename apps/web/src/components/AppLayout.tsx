import { NavLink, Outlet } from 'react-router';

function navLinkClass({ isActive }: { isActive: boolean }): string {
    return isActive ? 'site-nav__link site-nav__link--active' : 'site-nav__link';
}

export function AppLayout() {
    return (
        <>
            <a className="skip-link" href="#main">
                Skip to main content
            </a>
            <header className="site-header">
                <div className="container site-header__inner">
                    <NavLink to="/" className="brand">
                        Seatlock
                    </NavLink>
                    <nav aria-label="Main">
                        <ul className="site-nav">
                            <li>
                                <NavLink to="/" end className={navLinkClass}>
                                    Search
                                </NavLink>
                            </li>
                            <li>
                                <NavLink to="/lookup" className={navLinkClass}>
                                    Find my purchase
                                </NavLink>
                            </li>
                        </ul>
                    </nav>
                </div>
            </header>
            <main id="main" className="container main">
                <Outlet />
            </main>
        </>
    );
}
