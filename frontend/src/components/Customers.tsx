import ActionMenu from './ActionMenu';
import { smartFilter } from '../services/smartSearch';
import { useFirstLoad, useRefreshKey } from '../services/liveRefresh';
import { openSms } from '../services/sms';
import { useAccess } from '../services/access';
import React, { useEffect, useState } from 'react';
import { useDataStore } from '../store/index';
import { customerAPI } from '../services/api';
import { Customer } from '../types/index';
import { Trash2, Edit2, Plus, Search } from 'lucide-react';
import { EntityLink } from '../ui';

const Customers: React.FC = () => {
  const { staff } = useAccess();
  const readOnly = staff?.role === 'technician';
  const { customers, setCustomers, loading, setLoading } = useDataStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<Partial<Customer>>({});

  const refresh = useRefreshKey(),
    firstLoad = useFirstLoad();
  useEffect(() => {
    fetchCustomers();
  }, [refresh]);

  const fetchCustomers = async () => {
    try {
      if (firstLoad.first) setLoading(true);
      const response = await customerAPI.getAll();
      setCustomers(response.data);
    } catch (error) {
      console.error('Failed to fetch customers:', error);
    } finally {
      firstLoad.done();
      setLoading(false);
    }
  };

  const handleAddCustomer = async () => {
    if (!formData.name?.trim()) return;
    try {
      if (editingId) {
        await customerAPI.update(editingId, formData);
      } else {
        await customerAPI.create(formData);
      }
      setFormData({});
      setEditingId(null);
      setShowForm(false);
      fetchCustomers();
    } catch (error) {
      console.error('Failed to save customer:', error);
    }
  };

  const handleDelete = async (id: string) => {
    if (confirm('Are you sure you want to delete this customer?')) {
      try {
        await customerAPI.delete(id);
        fetchCustomers();
      } catch (error) {
        console.error('Failed to delete customer:', error);
      }
    }
  };

  const filteredCustomers = smartFilter(
    customers,
    searchTerm,
    (c) => `${c.name} ${c.mobile || ''} ${c.city || ''} ${c.address || ''}`,
  );

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-8">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-4xl font-bold text-gray-900">Customers</h1>
          <button
            disabled={readOnly}
            onClick={() => {
              setShowForm(!showForm);
              setEditingId(null);
              setFormData({});
            }}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg flex items-center space-x-2 hover:bg-blue-700"
          >
            <Plus size={20} />
            <span>Add Customer</span>
          </button>
        </div>

        {/* Add/Edit Form */}
        {showForm && (
          <div data-editing="true" className="bg-white rounded-lg shadow p-6 mb-6">
            <h2 className="text-xl font-bold mb-4">{editingId ? 'Edit Customer' : 'Add New Customer'}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <input
                type="text"
                placeholder="Full Name"
                value={formData.name || ''}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <input
                type="tel"
                placeholder="Mobile Number (optional)"
                value={formData.mobile || ''}
                onChange={(e) => setFormData({ ...formData, mobile: e.target.value })}
                className="px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <input
                type="text"
                placeholder="Address"
                value={formData.address || ''}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                className="px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {(['city', 'pin_code', 'gstin'] as const).map((key) => (
                <input
                  key={key}
                  aria-label={key === 'city' ? 'City / village' : key === 'pin_code' ? 'Pin code' : 'GSTIN'}
                  placeholder={key === 'city' ? 'City / village' : key === 'pin_code' ? 'Pin code' : 'GSTIN (optional)'}
                  value={formData[key] || ''}
                  onChange={(e) => setFormData({ ...formData, [key]: e.target.value })}
                  className="px-4 py-2 border rounded-lg"
                />
              ))}
              <input
                type="email"
                placeholder="Email"
                value={formData.email || ''}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="flex space-x-3 mt-4">
              <button
                onClick={handleAddCustomer}
                className="bg-green-600 text-white px-6 py-2 rounded-lg hover:bg-green-700"
              >
                {editingId ? 'Update' : 'Create'}
              </button>
              <button
                onClick={() => {
                  setShowForm(false);
                  setFormData({});
                  setEditingId(null);
                }}
                className="bg-gray-400 text-white px-6 py-2 rounded-lg hover:bg-gray-500"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Search */}
        <div className="mb-6 relative">
          <Search className="absolute left-3 top-3 text-gray-400" size={20} />
          <input
            type="text"
            placeholder="Search by name or mobile..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {/* Customers Table */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          {loading ? (
            <p className="p-6 text-center text-gray-500">Loading...</p>
          ) : filteredCustomers.length === 0 ? (
            <p className="p-6 text-center text-gray-500">No customers found</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="ui-table w-full">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-700">Name</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-700">Mobile</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-700">Address</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-700">Email</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-700">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredCustomers.map((customer) => (
                    <tr key={customer.id} className="hover:bg-gray-50">
                      <td className="px-6 py-4 font-medium">
                        <EntityLink kind="customer" id={customer.id}>
                          {customer.name}
                        </EntityLink>
                      </td>
                      <td className="px-6 py-4">{customer.mobile}</td>
                      <td className="px-6 py-4">
                        {[customer.address, customer.city, customer.pin_code].filter(Boolean).join(', ')}
                      </td>
                      <td className="px-6 py-4">{customer.email || '-'}</td>
                      <td className="px-6 py-4">
                        <ActionMenu label={customer.name}>
                          {!readOnly && (
                            <button
                              className="shop-secondary"
                              disabled={!customer.mobile}
                              onClick={() =>
                                openSms({
                                  customer_id: customer.id,
                                  customer_name: customer.name,
                                  phone: customer.mobile,
                                })
                              }
                            >
                              New SMS
                            </button>
                          )}
                          <button
                            disabled={readOnly}
                            onClick={() => {
                              setFormData(customer);
                              setEditingId(customer.id);
                              setShowForm(true);
                            }}
                            className="text-blue-600 hover:text-blue-800"
                          >
                            <Edit2 size={18} /> Edit
                          </button>
                          <button
                            disabled={staff?.role !== 'owner'}
                            onClick={() => handleDelete(customer.id)}
                            className="danger"
                          >
                            <Trash2 size={18} /> Delete
                          </button>
                        </ActionMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="mt-4 text-sm text-gray-600">
          Total: {filteredCustomers.length} customer{filteredCustomers.length !== 1 ? 's' : ''}
        </p>
      </div>
    </div>
  );
};

export default Customers;
