import SearchSelect from './SearchSelect';
type Customer = { id: string; name: string; mobile?: string; city?: string; address?: string };
export default function CustomerSelector({
  customers,
  value,
  onChange,
  onAdd,
  disabled = false,
  placeholder = 'Walk-in customer',
}: {
  customers: Customer[];
  value: string;
  onChange: (id: string) => void;
  onAdd?: () => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <SearchSelect
      label="Customer"
      labelAction={
        onAdd ? (
          <button type="button" className="customer-add-button" onClick={onAdd}>
            + Add customer
          </button>
        ) : undefined
      }
      value={value}
      onChange={onChange}
      disabled={disabled}
      placeholder={placeholder}
      options={customers.map((customer) => ({
        value: customer.id,
        label: `${customer.name} ${customer.mobile || ''}`,
        search: `${customer.city || ''} ${customer.address || ''}`,
      }))}
    />
  );
}
