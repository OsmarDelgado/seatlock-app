import { Link } from 'react-router';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';

interface PaginationProps {
    page: number;
    pageCount: number;
    /** Query string (with `?`) of the given page, so the links keep every other filter. */
    hrefForPage: (page: number) => string;
}

export function Pagination({ page, pageCount, hrefForPage }: PaginationProps) {
    return (
        <nav aria-label="Pagination" className="pagination">
            {page > 1 ? (
                <Link to={hrefForPage(page - 1)} className="button button--secondary" rel="prev">
                    <ChevronLeftIcon />
                    Previous
                </Link>
            ) : (
                <span className="button button--secondary" aria-disabled="true">
                    <ChevronLeftIcon />
                    Previous
                </span>
            )}
            <span className="pagination__status" aria-live="polite">
                Page {page} of {pageCount}
            </span>
            {page < pageCount ? (
                <Link to={hrefForPage(page + 1)} className="button button--secondary" rel="next">
                    Next
                    <ChevronRightIcon />
                </Link>
            ) : (
                <span className="button button--secondary" aria-disabled="true">
                    Next
                    <ChevronRightIcon />
                </span>
            )}
        </nav>
    );
}
