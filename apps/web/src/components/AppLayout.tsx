import { Link, NavLink, Outlet } from 'react-router';
import { TicketIcon } from './icons';

export function AppLayout() {
    return (
        <>
            <a className="skip-link" href="#main">
                Skip to main content
            </a>
            <header className="site-header">
                <div className="container site-header__inner">
                    <Link to="/" className="brand">
                        <TicketIcon />
                        Seatlock
                    </Link>
                    <nav aria-label="Main">
                        <ul className="site-nav">
                            <li>
                                <NavLink to="/" end className="site-nav__link">
                                    Search
                                </NavLink>
                            </li>
                            <li>
                                <NavLink to="/lookup" className="site-nav__link">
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
            <footer className="site-footer">
                <p className="container">Seatlock · Transparent ticketing</p>
            </footer>
        </>
    );
}
