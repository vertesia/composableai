interface IdentifierProps {
    children: string | number;
}

/**
 * An identifier (an object id, a source id, a hash): in the monospace face, so its characters line up
 * and read one by one, and as typed (no thousands separator on a numeric id).
 */
export function Identifier({ children }: IdentifierProps) {
    return (
        <span data-slot="identifier" className="font-mono">
            {String(children)}
        </span>
    );
}
